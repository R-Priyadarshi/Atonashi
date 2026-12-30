/**
 * ATONASHI — A button that works while it is held (Stage 53)
 *
 * For "Hold to talk": the microphone is on from the press until the finger, the mouse or the key is
 * up, and never longer. Whatever takes the press away, a call that comes in, another window, a
 * finger that slides off the screen, ends it as well.
 */

/** Calls `change(true)` as `button` is pressed and `change(false)` once it is let go. Returns what lets go of it. */
export function whileHeld(button, change) {
  let by = null; // the pointer, the key or the click that holds it
  const press = (who) => {
    if (by !== null || button.disabled) return;
    by = who;
    change(true);
  };
  const letGo = (who = by) => {
    if (by === null || who !== by) return;
    by = null;
    change(false);
  };
  const isKey = ({ key }) => key === ' ' || key === 'Enter';

  button.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    // Held is held, also where the finger or the mouse has moved off it.
    try { button.setPointerCapture(event.pointerId); } catch {}
    press(event.pointerId);
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(name, (event) => letGo(event.pointerId));
  button.addEventListener('keydown', (event) => {
    if (!isKey(event)) return;
    event.preventDefault();
    if (!event.repeat) press(event.key);
  });
  button.addEventListener('keyup', (event) => {
    if (!isKey(event)) return;
    event.preventDefault();
    letGo(event.key);
  });
  // A screen reader or a switch clicks and cannot hold: once to start, and once more to stop.
  button.addEventListener('click', (event) => {
    if (event.detail) return;
    if (by === 'click') letGo();
    else press('click');
  });
  button.addEventListener('blur', () => { if (by !== 'click') letGo(); });
  button.addEventListener('contextmenu', (event) => event.preventDefault());
  document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); });
  return letGo;
}
