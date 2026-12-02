import { clamp, playerPosition, sideSign } from '../shared/court.js';

export function attachControls(canvas, arena, side, { active, send, pause, unlock }) {
  const listeners = new AbortController();
  const listen = (target, name, fn) => target.addEventListener(name, fn, { signal: listeners.signal });
  const directions = {
    KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
    KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1],
  };
  const keys = new Set();
  const sign = sideSign(side);
  let drag = null, preview = null, lastDragSent = 0, dirty = false, release = null;
  let recentAim = null, aimAt = -Infinity;
  let lastPhase;

  function keyboardMove() {
    preview = release = null;
    let x = 0, z = 0;
    for (const code of keys) { x += directions[code][0]; z += directions[code][1]; }
    const length = Math.max(1, Math.hypot(x, z));
    if (x || z) send({ type: 'move', x: sign * x / length, z: sign * z / length });
    else send({ type: 'stop' });
    if (x) { recentAim = sign * Math.sign(x) * .97; aimAt = performance.now(); }
  }
  function flush(now) {
    if (!dirty || !preview) return;
    send({ type: 'drag', ...preview });
    lastDragSent = now;
    dirty = false;
  }
  function cancel() {
    const pointer = drag?.id;
    if (drag || keys.size) send({ type: 'stop' });
    drag = preview = release = null;
    dirty = false;
    keys.clear();
    if (pointer != null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  }
  function hit(shot) {
    if (!active()) return;
    unlock();
    const aim = performance.now() - aimAt < 550 ? recentAim : undefined;
    send({ type: 'hit', shot, aim });
  }
  listen(canvas, 'pointerdown', event => {
    if (!active() || drag || event.button !== 0 || !arena.hitPlayer(event.clientX, event.clientY)) return;
    event.preventDefault();
    unlock();
    const foot = arena.screenFoot(side);
    release = null;
    drag = { id: event.pointerId, dx: foot.x - event.clientX, dy: foot.y - event.clientY, lastX: event.clientX };
    keys.clear();
    send({ type: 'stop' });
    preview = arena.groundAt(foot.x, foot.y);
    canvas.setPointerCapture(event.pointerId);
  });
  function place(event) {
    const target = arena.groundAt(event.clientX + drag.dx, event.clientY + drag.dy);
    if (!target) return;
    const delta = event.clientX - drag.lastX;
    if (Math.abs(delta) > .75) { recentAim = sign * clamp(delta / 9, -1, 1); aimAt = performance.now(); }
    drag.lastX = event.clientX;
    preview = playerPosition(side, target.x, target.z);
    dirty = true;
  }
  listen(canvas, 'pointermove', event => {
    if (!drag || drag.id !== event.pointerId || !active()) return;
    place(event);
    if (performance.now() - lastDragSent >= 30) flush(performance.now());
  });
  listen(canvas, 'pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    place(event);
    flush(performance.now());
    const finalPosition = preview;
    cancel();
    preview = finalPosition;
    release = { at: performance.now(), confirmedAt: null };
  });
  listen(canvas, 'pointercancel', event => { if (drag?.id === event.pointerId) cancel(); });
  listen(canvas, 'lostpointercapture', event => { if (drag?.id === event.pointerId) cancel(); });
  listen(window, 'blur', cancel);
  listen(document, 'visibilitychange', () => { if (document.hidden) cancel(); });
  listen(window, 'keydown', event => {
    if (event.code === 'Escape' && !event.repeat) { event.preventDefault(); pause(); return; }
    if (!active() || event.ctrlKey || event.metaKey || event.altKey) return;
    if (directions[event.code]) {
      event.preventDefault();
      if (!event.repeat && !drag) { keys.add(event.code); keyboardMove(); }
    } else if (['Space', 'KeyQ', 'KeyE'].includes(event.code)) {
      event.preventDefault();
      if (!event.repeat) hit(event.code === 'KeyQ' ? 'slice' : event.code === 'KeyE' ? 'lob' : event.shiftKey ? 'power' : 'normal');
    }
  });
  listen(window, 'keyup', event => {
    if (!keys.delete(event.code)) return;
    event.preventDefault();
    if (active()) keyboardMove();
  });
  for (const btn of document.querySelectorAll('[data-shot]')) {
    listen(btn, 'pointerdown', event => { if (event.button === 0) { event.preventDefault(); hit(btn.dataset.shot); } });
    listen(btn, 'click', event => { if (!event.detail && !event.pointerType) hit(btn.dataset.shot); });
  }
  return {
    get preview() { return preview; },
    observe(state) {
      const reset = state.phase === 'ready' && lastPhase && lastPhase !== 'ready';
      lastPhase = state.phase;
      if (reset || ['point', 'round', 'over'].includes(state.phase)) {
        if (drag || preview || keys.size) cancel();
        aimAt = -Infinity;
        return;
      }
      if (!release || !preview) return;
      const player = state.players[side];
      if (Math.hypot(player.x - preview.x, player.z - preview.z) < .002) release.confirmedAt ??= performance.now();
    },
    frame(now) {
      if (dirty && now - lastDragSent >= 30) flush(now);
      if (release && (now - release.at > 1800 || (release.confirmedAt != null && now - release.confirmedAt > 70))) {
        preview = release = null;
      }
    },
    cancel,
    dispose() { cancel(); listeners.abort(); },
  };
}
