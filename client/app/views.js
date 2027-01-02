/**
 * The landing page and the dashboard, and which of the two shows. The landing page is fetched only
 * for somebody who sees it.
 */

import { defaultDashboardView } from './address.js';
import { page } from './state.js';
import { roomViewEl, joinCodeInput } from './elements.js';
import { setStatus } from './activity.js';
import { prefetchForOffline } from './offline.js';
import { syncNearby } from './nearby-devices.js';

const appRootEl = document.querySelector('.app');
const landingShellEl = document.getElementById('landing-shell');
const dashboardShellEl = document.getElementById('dashboard-shell');
const openDashboardEls = Array.from(document.querySelectorAll('[data-open-dashboard]'));
const returnLandingEls = Array.from(document.querySelectorAll('[data-return-landing]'));

export let dashboardRequested = defaultDashboardView;

// --- The landing page, fetched when it is first shown ---
//
// The landing page's HTML is part of index.html, but what makes it work is a script of its
// own (landing-react/). A visit that starts on the dashboard, a join link above all, never
// fetches that unless "About Atonashi" is pressed. On a visit that starts on the landing page,
// preloader-boot.js has already asked the browser for the file, so the request made here
// picks that up: there is no second fetch. Once the script has taken the HTML over, it marks
// the root data-ready.
//
// Some browsers keep a module that could not be fetched as failed under its address for as
// long as the page lives; newer ones fetch it again. Every further attempt here uses an
// address of its own, which works with both.
const LANDING_SCRIPT = 'landing-react/landing-react.js';
const LANDING_MOUNT_WAIT_MS = 3000;
const LANDING_RETRY_DELAY_MS = 1500;
let landingLoad = null;
let landingAttempts = 0;

function landingMounted() {
  return !!document.querySelector('#landing-react-root[data-ready]');
}

// Resolves true once the landing page works and false when it could not be fetched. Never
// rejects. A failed fetch is not kept: asking again tries again.
function ensureLandingLoaded() {
  if (landingMounted()) return Promise.resolve(true);
  if (landingLoad) return landingLoad;

  landingLoad = new Promise((resolve) => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = landingAttempts === 0 ? LANDING_SCRIPT : `${LANDING_SCRIPT}?attempt=${landingAttempts}`;
    landingAttempts += 1;
    script.onerror = () => {
      landingLoad = null;
      try { script.remove(); } catch {}
      resolve(false);
    };
    script.onload = () => {
      // The script has run. The page is ready a moment later.
      if (landingMounted()) {
        resolve(true);
        return;
      }
      const root = document.getElementById('landing-react-root');
      if (!root) {
        resolve(false);
        return;
      }
      let timer = null;
      const observer = new MutationObserver(() => {
        if (!landingMounted()) return;
        observer.disconnect();
        clearTimeout(timer);
        resolve(true);
      });
      timer = setTimeout(() => {
        observer.disconnect();
        resolve(landingMounted());
      }, LANDING_MOUNT_WAIT_MS);
      observer.observe(root, { attributes: true, attributeFilter: ['data-ready'] });
    };
    document.head.appendChild(script);
  });
  return landingLoad;
}

function scrollViewportToTop() {
  try {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch {
    try { window.scrollTo(0, 0); } catch {}
  }
}

// The browser's own bar takes the colour of the page under it: the landing page is dark, the app
// follows the device, and one that is left in a room gives no light.
const themeColorEl = document.querySelector('meta[name="theme-color"]');
const lightDevice = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: light)') : null;
export function syncThemeColor() {
  if (!themeColorEl) return;
  const light = !!(lightDevice && lightDevice.matches) && document.body.classList.contains('body-shell-dashboard');
  if (roomViewEl && !roomViewEl.hidden) themeColorEl.content = '#000000';
  else themeColorEl.content = light ? '#faf9f6' : '#050b14';
}

export function renderShellView() {
  const blocked = landingViewBlocked();
  const dashboardVisible = dashboardRequested || blocked;
  const landingVisible = !dashboardVisible;
  const canReturnToLanding = dashboardVisible && !blocked;

  if (appRootEl) {
    appRootEl.classList.toggle('app-shell-landing', landingVisible);
    appRootEl.classList.toggle('app-shell-dashboard', dashboardVisible);
  }
  try {
    document.body.classList.toggle('body-shell-landing', landingVisible);
    document.body.classList.toggle('body-shell-dashboard', dashboardVisible);
  } catch {}
  syncThemeColor();
  if (landingShellEl) landingShellEl.hidden = !landingVisible;
  if (dashboardShellEl) dashboardShellEl.hidden = !dashboardVisible;
  // From here on, the two lines above decide what is seen (preloader-boot.js).
  document.documentElement.classList.remove('atonashi-opens-dashboard');

  for (let i = 0; i < returnLandingEls.length; i++) {
    returnLandingEls[i].hidden = !canReturnToLanding;
  }

  syncNearby();
  if (canReturnToLanding) prefetchForOffline();
}

export function requestDashboardView() {
  dashboardRequested = true;
  renderShellView();
  scrollViewportToTop();
}

// The landing page is not shown while there is a room: the dashboard is where that is.
function landingViewBlocked() {
  return !!page.activeRoomId || !!(page.ws && page.ws.readyState === WebSocket.OPEN);
}

async function requestLandingView() {
  if (landingViewBlocked()) return;

  if (!landingMounted()) {
    // This visit started on the dashboard, so the landing page has to be fetched first. The
    // dashboard stays in place until it is there.
    for (const el of returnLandingEls) {
      el.disabled = true;
      el.setAttribute('aria-busy', 'true');
    }
    const loaded = await ensureLandingLoaded();
    for (const el of returnLandingEls) {
      el.disabled = false;
      el.removeAttribute('aria-busy');
    }
    if (!loaded) {
      setStatus('Could not open the About page. Check the connection and try again.');
      return;
    }
    // A room may have been created or joined while it was on its way.
    if (landingViewBlocked()) return;
  }

  dashboardRequested = false;
  renderShellView();
  scrollViewportToTop();
}

// "Install app" appears only while the browser offers to install Atonashi (preloader-boot.js
// keeps that offer); pressing it opens the browser's own dialog.
const installAppBtn = document.getElementById('install-app');
function renderInstallOffer() {
  if (!installAppBtn) return;
  const install = window.__atonashiInstall;
  installAppBtn.hidden = !(install && install.available());
}

export function startViews() {
  // A visit that starts on the landing page: fetch it now, and once more if that fails. The
  // intro stays in front until it is there (preloader.js).
  if (!defaultDashboardView) {
    ensureLandingLoaded().then((loaded) => {
      if (!loaded) setTimeout(() => { ensureLandingLoaded(); }, LANDING_RETRY_DELAY_MS);
    });
  }
  if (lightDevice && typeof lightDevice.addEventListener === 'function') lightDevice.addEventListener('change', syncThemeColor);

  for (let i = 0; i < openDashboardEls.length; i++) {
    openDashboardEls[i].addEventListener('click', (event) => {
      event.preventDefault();
      requestDashboardView();
    });
  }

  for (let i = 0; i < returnLandingEls.length; i++) {
    returnLandingEls[i].addEventListener('click', (event) => {
      event.preventDefault();
      requestLandingView();
    });
  }

  window.addEventListener('atonashi:open-dashboard', (event) => {
    requestDashboardView();
    // "Join with a code" on the landing page: straight to where the code is typed.
    if (event.detail && event.detail.join && joinCodeInput) {
      joinCodeInput.scrollIntoView({ block: 'center' });
      joinCodeInput.focus({ preventScroll: true });
    }
  });

  window.addEventListener('atonashi:return-landing', () => {
    requestLandingView();
  });
  if (installAppBtn) {
    installAppBtn.addEventListener('click', () => {
      const install = window.__atonashiInstall;
      if (install) install.prompt();
    });
    window.addEventListener('atonashi:install-offer', renderInstallOffer);
    renderInstallOffer();
  }
}
