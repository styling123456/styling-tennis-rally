import * as T from 'three';
import { COURT, clamp } from '../shared/court.js';
import { makeShapes, canvasMap, disposeTree } from './mesh-kit.js';
import { createStadium } from './stadium.js';
import { createPlayer } from './players.js';
import { loadRoster } from './roster.js';

function shadowMap() {
  return canvasMap(64, 64, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w * 0.49);
    g.addColorStop(0, 'rgba(6,17,29,.80)');
    g.addColorStop(0.48, 'rgba(8,20,30,.51)');
    g.addColorStop(1, 'rgba(8,20,30,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

function shadow(scene, tex, w, d) {
  const plane = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      opacity: 0.83,
      toneMapped: false,
    }),
  );
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = 0.028;
  plane.scale.set(w, d, 1);
  scene.add(plane);
  return plane;
}

function tennisBall(scene) {
  const ball = new T.Group();
  ball.name = 'Tennis ball';
  const shell = new T.Mesh(
    new T.SphereGeometry(1, 18, 14),
    new T.MeshStandardMaterial({
      color: '#daff41',
      emissive: '#859f22',
      emissiveIntensity: 0.28,
      roughness: 0.9,
    }),
  );
  ball.add(shell);
  const seam = [];
  for (let k = 0; k < 72; k++) {
    const a = (k / 72) * Math.PI * 2,
      lat = 0.64 * Math.cos(2 * a);
    seam.push(new T.Vector3(Math.cos(a) * Math.cos(lat), Math.sin(lat), Math.sin(a) * Math.cos(lat)).multiplyScalar(1.004));
  }
  ball.add(
    new T.Mesh(
      new T.TubeGeometry(new T.CatmullRomCurve3(seam, true), 72, 0.043, 5, true),
      new T.MeshBasicMaterial({ color: '#f8ffd8' }),
    ),
  );
  scene.add(ball);
  const trace = canvasMap(64, 64, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(240,255,135,1)');
    g.addColorStop(0.45, 'rgba(219,255,108,.70)');
    g.addColorStop(1, 'rgba(207,255,99,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  });
  const tail = Array.from({ length: 6 }, () => {
    const sprite = new T.Sprite(
      new T.SpriteMaterial({ map: trace, transparent: true, depthWrite: false, opacity: 0.2, toneMapped: false }),
    );
    scene.add(sprite);
    return sprite;
  });
  const impactMap = canvasMap(96, 96, (c, w, h) => {
    c.translate(w / 2, h / 2);
    c.strokeStyle = '#f6ffe5';
    c.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      c.rotate(Math.PI / 3);
      c.lineWidth = i % 2 ? 3 : 4.5;
      c.beginPath();
      c.moveTo(0, 17 + (i % 2) * 3);
      c.lineTo(0, 32 + (i % 2) * 9);
      c.stroke();
    }
  });
  const impact = new T.Sprite(new T.SpriteMaterial({ map: impactMap, transparent: true, depthWrite: false, toneMapped: false }));
  impact.visible = false;
  scene.add(impact);
  return { ball, tail, impact };
}

function cameraFit(camera, width, height, side) {
  const aspect = width / height,
    portrait = clamp((1.34 - aspect) / 0.83, 0, 1);
  const sign = side === 0 ? 1 : -1;
  camera.aspect = aspect;
  camera.position.set(0, T.MathUtils.lerp(9.4, 17.5, portrait), sign * T.MathUtils.lerp(23.7, 23.4, portrait));
  camera.lookAt(0, 0.32, sign * T.MathUtils.lerp(-0.4, 3.0, portrait));
  camera.updateMatrixWorld(true);
  const point = new T.Vector3();
  // Keep the nearest legal player and both sidelines inside the viewport.
  let tan = 0.337;
  for (const z of [-COURT.playerFar, COURT.playerFar])
    for (const y of [0, 2.03]) {
      point.set(COURT.playerX + 0.63, y, z).applyMatrix4(camera.matrixWorldInverse);
      tan = Math.max(tan, Math.abs(point.x / -point.z) / (aspect * 0.94), Math.abs(point.y / -point.z) / 0.89);
    }
  camera.fov = T.MathUtils.radToDeg(2 * Math.atan(tan));
  camera.updateProjectionMatrix();
}

function smoothMatch(previous, current, t) {
  if (!previous || previous.phase !== current.phase || current.time <= previous.time || current.time - previous.time > 0.2)
    return current;
  const a = clamp(t / (current.time - previous.time), 0, 1);
  const between = (old, now) => T.MathUtils.lerp(old, now, a);
  const players = current.players.map((p, i) => {
    const from = previous.players[i];
    return Math.hypot(from.x - p.x, from.z - p.z) > 2 ? p : { ...p, x: between(from.x, p.x), z: between(from.z, p.z) };
  });
  const hit =
    current.events?.some((e) => e.type === 'hit' && e.at > previous.time + 1e-5) ||
    (current.event?.type === 'hit' && current.event.id !== previous.event?.id);
  if (hit) return { ...current, players };
  const old = previous.ball,
    ball = current.ball;
  return {
    ...current,
    time: between(previous.time, current.time),
    players,
    ball: { ...ball, x: between(old.x, ball.x), y: between(old.y, ball.y), z: between(old.z, ball.z) },
  };
}

export function createArena(canvas, { side = 0, surface = 'hard', onFrame } = {}) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(48, 1, 0.09, 230);
  const shapes = makeShapes(),
    stadium = createStadium(scene, shapes, surface, side);
  const players = [createPlayer(scene, shapes, 0), createPlayer(scene, shapes, 1)];
  const { ball, tail, impact } = tennisBall(scene),
    groundShade = shadowMap();
  const playerShadows = players.map(() => shadow(scene, groundShade, 1.14, 0.68));
  const ballShadow = shadow(scene, groundShade, 0.3, 0.27);
  const ray = new T.Raycaster(),
    cursor = new T.Vector2(),
    plane = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const world = new T.Vector3();
  let rect = canvas.getBoundingClientRect(),
    dead = false,
    last = null,
    prior = null,
    received = 0,
    lastEvent = null;
  const resize = () => {
    rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    renderer.setSize(Math.round(rect.width), Math.round(rect.height), false);
    cameraFit(camera, rect.width, rect.height, side);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  loadRoster(players, stadium, scene, () => dead).catch((error) => console.warn('角色清单读取失败', error.message));

  function project(x, y, z) {
    rect = canvas.getBoundingClientRect();
    world.set(x, y, z).project(camera);
    return { x: rect.left + ((world.x + 1) * rect.width) / 2, y: rect.top + ((1 - world.y) * rect.height) / 2 };
  }
  function setRay(x, y) {
    rect = canvas.getBoundingClientRect();
    cursor.set(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2);
    ray.setFromCamera(cursor, camera);
  }
  function groundAt(x, y) {
    setRay(x, y);
    if (!ray.ray.intersectPlane(plane, world)) return null;
    return { x: world.x, z: world.z };
  }
  function hitPlayer(x, y) {
    if (!last) return false;
    const person = players[side];
    setRay(x, y);
    const hit = ray.intersectObject(person.model?.group ?? person.parts.rig, true);
    return hit.some(({ object }) => {
      for (let node = object; node && node !== person.root; node = node.parent)
        if (!node.visible || node.name === 'Racket') return false;
      return true;
    });
  }
  function screenFoot(index = side) {
    const p = players[index].root.position;
    return project(p.x, 0, p.z);
  }
  function render(state, dt, preview) {
    if (dead || !state?.players?.length || !state.ball) return;
    const now = performance.now() / 1000;
    if (!last || state.time !== last.time || state.phase !== last.phase || state.event?.id !== last.event?.id) {
      prior = last;
      last = state;
      received = now;
    }
    let s = smoothMatch(prior, last, now - received);
    if (preview) {
      const visiblePlayers = [...s.players];
      const local = visiblePlayers[side];
      const heldBall = s.phase === 'ready' && s.server === side;
      const visibleBall = heldBall ? { ...s.ball, x: s.ball.x + preview.x - local.x, z: s.ball.z + preview.z - local.z } : s.ball;
      visiblePlayers[side] = { ...visiblePlayers[side], x: preview.x, z: preview.z };
      s = { ...s, players: visiblePlayers, ball: visibleBall };
    }
    const frame = clamp(dt || 1 / 60, 0.001, 0.1);
    for (let i = 0; i < 2; i++) {
      const p = s.players[i];
      players[i].render(s, p, frame);
      const sh = playerShadows[i];
      sh.position.x = p.x + 0.068;
      sh.position.z = p.z + (side === 0 ? 0.06 : -0.06);
    }
    stadium.updateScore(s);
    const b = s.ball;
    const distance = camera.position.distanceTo(world.set(b.x, b.y, b.z));
    const metersPerPixel = (2 * distance * Math.tan(T.MathUtils.degToRad(camera.fov / 2))) / Math.max(1, rect.height);
    const radius = Math.max(0.09, metersPerPixel * 2.9);
    ball.position.set(b.x, Math.max(radius * 0.85, b.y), b.z);
    ball.scale.setScalar(radius);
    ball.rotation.z = s.time * 3;
    ball.rotation.x = s.time * (s.phase === 'rally' ? 11 : 2);
    const height = Math.max(0, b.y),
      size = 0.2 + Math.min(height, 4) * 0.065;
    ballShadow.scale.set(size, size * 0.86, 1);
    ballShadow.material.opacity = Math.max(0.22, 0.86 - height * 0.12);
    ballShadow.position.x = b.x + 0.043 * height;
    ballShadow.position.z = b.z + 0.048 * height;
    const flying = s.phase === 'rally' && s.time >= (s.holdUntil ?? 0) && Math.hypot(b.vx, b.vy, b.vz) > 5;
    for (let i = 0; i < tail.length; i++) {
      const sprite = tail[i];
      sprite.visible = flying;
      if (!flying) continue;
      const delay = (i + 1) * 0.007;
      sprite.position.set(b.x - b.vx * delay, Math.max(radius * 0.5, b.y - b.vy * delay), b.z - b.vz * delay);
      sprite.scale.setScalar(radius * (1.65 - i * 0.15));
      sprite.material.opacity = 0.39 - i * 0.048;
    }
    for (const event of s.events ?? [s.event]) {
      if (event?.type === 'hit' && (!lastEvent || event.id > lastEvent.id || event.at > lastEvent.at)) lastEvent = event;
    }
    const age = lastEvent ? s.time - lastEvent.at : 9;
    impact.visible = age >= -0.01 && age < 0.16;
    if (impact.visible) {
      impact.position.set(lastEvent.x, lastEvent.y, lastEvent.z);
      impact.scale.setScalar(0.42 + Math.max(0, age) * 3.4);
      impact.material.opacity = 1 - clamp(age / 0.16, 0, 1);
    }
    renderer.render(scene, camera);
    onFrame?.();
  }
  function dispose() {
    dead = true;
    observer.disconnect();
    for (const p of players) p.model?.mixer.stopAllAction();
    disposeTree(scene);
    // Unused primitives may exist for a particular venue.
    for (const geometry of Object.values(shapes)) geometry.dispose();
    renderer.resetState();
    renderer.dispose();
  }
  return { render, hitPlayer, groundAt, screenFoot, project, dispose };
}
