/**
 * ATONASHI — The small window of a call (Stage 53, client/small-window.js)
 *
 * COVERS:
 * 1. A browser that gives a page a window of its own: the whole call goes into it, looks and
 *    language with it, and comes back to its place when that is closed, however it is closed.
 * 2. Its pictures go on after each move: a video stops when it is put into another page.
 * 3. Any other browser keeps the others' camera on top, and only while there is one. A picture made
 *    for this alone ends with it; one that belongs to the call goes on.
 * 4. One at a time, also after a double click, and a refusal leaves everything where it was.
 * 5. It says when its window has another size: the page it came from may be out of sight.
 */

// Loaded before there is a page to stand in for.
import '../i18n.js';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

// Who stands where, and how often each video was started.
function page({ own, topmost = true } = {}) {
  const sheet = { cssRules: [{ cssText: '.call { color: red; }' }, { cssText: '.face { width: 1px; }' }] };
  const document = {
    title: '(1) Atonashi',
    baseURI: 'https://example.test/',
    documentElement: { lang: 'hi' },
    styleSheets: [sheet],
    pictureInPictureEnabled: topmost,
    pictureInPictureElement: null,
    async exitPictureInPicture() { document.pictureInPictureElement.leave(); },
    createComment: () => ({ replaceWith: (el) => { view.at = 'the page'; assert(el === view, 'the call comes back'); } }),
  };
  const video = { srcObject: {}, plays: 0, async play() { video.plays += 1; } };
  const blank = { srcObject: null, play() { throw new Error('nothing to play'); } };
  const view = { at: 'the page', before() {}, querySelectorAll: () => [video, blank] };
  const windows = [];
  const documentPictureInPicture = own && {
    async requestWindow(size) {
      if (own === 'refused') throw new Error('no press');
      const listeners = { pagehide: [], resize: [] };
      const small = {
        size,
        document: { documentElement: {}, body: { append: (el) => { el.at = 'the window'; } } },
        CSSStyleSheet: class { replaceSync(text) { this.text = text; } },
        addEventListener: (type, fn) => { listeners[type].push(fn); },
        resize: () => { for (const fn of listeners.resize) fn(); },
        close: () => { for (const fn of listeners.pagehide) fn(); },
      };
      windows.push(small);
      return small;
    },
  };
  return { document, documentPictureInPicture, view, video, windows };
}

let copies = 0;

async function windowOf(world, { shows = () => true, picture } = {}) {
  for (const name of ['document', 'documentPictureInPicture']) Object.defineProperty(globalThis, name, { value: world[name], configurable: true, writable: true });
  const { SmallWindow } = await import(`../small-window.js?as=${copies += 1}`);
  world.moves = 0;
  world.sizes = 0;
  return new SmallWindow(world.view, {
    shows, picture, moved: () => { world.moves += 1; }, resized: () => { world.sizes += 1; },
  });
}

async function testOwnWindow() {
  const world = page({ own: true });
  const { view, video, windows } = world;
  const small = await windowOf(world, { shows: () => false });
  assert(small.possible && !small.isOpen, 'possible with no camera on as well');
  await Promise.all([small.open(), small.open()]);
  await small.open();
  const [win] = windows;
  assert(windows.length === 1 && small.isOpen && world.moves === 1, 'one window, told once');
  assert(view.at === 'the window' && video.plays === 1, 'the call is in it, and its picture goes on');
  assert(win.document.title === '(1) Atonashi' && win.document.documentElement.lang === 'hi', 'with the name and the language of the page');
  assert(win.document.adoptedStyleSheets[0].text === '.call { color: red; }\n.face { width: 1px; }', 'and its looks, without fetching anything');
  small.check();
  assert(small.isOpen, 'it stays when a camera goes off');
  assert(world.sizes === 0, 'of its size nothing is said until it changes');
  win.resize();
  assert(world.sizes === 1 && world.moves === 1, 'and then once');
  win.close();
  assert(!small.isOpen && view.at === 'the page' && video.plays === 2 && world.moves === 2, 'closed by the person, the call is back in the page');
  await small.open();
  small.close();
  assert(windows.length === 2 && !small.isOpen && view.at === 'the page' && world.moves === 4, 'closed by the app as well');

  const refused = page({ own: 'refused' });
  const none = await windowOf(refused);
  const error = await none.open().catch((err) => err);
  assert(/no press/.test(error.message) && !none.isOpen && refused.view.at === 'the page' && !refused.moves, 'a refusal is passed on, and all is where it was');
  const again = await none.open().catch((err) => err);
  assert(/no press/.test(again && again.message), 'and the next press asks again');
}

async function testPicture() {
  assert(!(await windowOf(page({ topmost: false }))).possible, 'a browser that keeps nothing on top');
  for (const ofTheCall of [false, true]) {
    const world = page();
    const track = { stopped: false, stop() { track.stopped = true; } };
    const left = [];
    const video = {
      isConnected: ofTheCall,
      srcObject: { getTracks: () => [track] },
      async requestPictureInPicture() { world.document.pictureInPictureElement = video; },
      addEventListener: (type, fn) => { if (type === 'leavepictureinpicture') left.push(fn); },
      leave() {
        world.document.pictureInPictureElement = null;
        for (const fn of left.splice(0)) fn();
      },
    };
    let on = false;
    const small = await windowOf(world, { shows: () => on, picture: async () => video });
    assert(!small.possible, 'not while there is no camera to show');
    await small.open();
    assert(!small.isOpen, 'nor is it opened then');
    on = true;
    await small.open();
    assert(small.possible && small.isOpen && world.moves === 1 && world.view.at === 'the page', 'the camera is on top, the call where it was');
    small.check();
    assert(small.isOpen, 'it stays while there is a picture');
    on = false;
    small.check();
    await Promise.resolve();
    assert(!small.isOpen && world.moves === 2 && world.video.plays === 1, 'and goes with it');
    assert(track.stopped === !ofTheCall, ofTheCall ? 'the camera of the call goes on' : 'what was made for this alone ends');
  }
}

export async function runSmallWindowTest() {
  const kept = ['document', 'documentPictureInPicture'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  try {
    await testOwnWindow();
    await testPicture();
  } finally {
    for (const [name, was] of kept) {
      delete globalThis[name];
      if (was) Object.defineProperty(globalThis, name, was);
    }
  }
  console.log('PASS: the small window (the whole call in it and back, or a camera on top, refused)');
}
