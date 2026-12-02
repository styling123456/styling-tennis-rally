import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp } from '../shared/court.js';

const up = new T.Vector3(0, 1, 0),
  down = new T.Vector3(0, -1, 0);
const v = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const point = (a, b, f) => a.clone().lerp(b, f);
const ease = (t) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
export const RACKET_CENTER = 0.59;

function joint(parent, name, x = 0, y = 0, z = 0) {
  const obj = new T.Group();
  obj.name = name;
  obj.position.set(x, y, z);
  parent.add(obj);
  return obj;
}

// Bake details sharing a joint into one vertex-colored mesh. Only the articulated
// joints require individual draws; the seam lines and hair strands move with them.
function sculpt(parent, shapes, material) {
  const parts = [];
  const dummy = new T.Object3D();
  function add(geo, x, y, z, sx, sy, sz, color, rx = 0, ry = 0, rz = 0) {
    const src = typeof geo === 'string' ? shapes[geo] : geo;
    const g = src.index ? src.toNonIndexed() : src.clone();
    g.deleteAttribute('uv');
    dummy.position.set(x, y, z);
    dummy.scale.set(sx, sy, sz);
    dummy.rotation.set(rx, ry, rz);
    dummy.updateMatrix();
    g.applyMatrix4(dummy.matrix);
    const rgb = new T.Color(color),
      values = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < values.length; i += 3) {
      values[i] = rgb.r;
      values[i + 1] = rgb.g;
      values[i + 2] = rgb.b;
    }
    g.setAttribute('color', new T.BufferAttribute(values, 3));
    parts.push(g);
    if (typeof geo !== 'string') src.dispose();
  }
  function bar(a, b, r, col) {
    const delta = b.clone().sub(a),
      mid = point(a, b, 0.5);
    const rot = new T.Euler().setFromQuaternion(new T.Quaternion().setFromUnitVectors(up, delta.clone().normalize()));
    add('post', mid.x, mid.y, mid.z, r, delta.length(), r, col, rot.x, rot.y, rot.z);
  }
  function finish() {
    if (!parts.length) return;
    const g = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    parent.add(new T.Mesh(g, material));
  }
  return { add, bar, finish };
}

function profile(rings, segments = 18) {
  return new T.LatheGeometry(
    rings.map(([y, r]) => new T.Vector2(r, y)),
    segments,
  );
}

function spike(start, bend, tip, r, widthZ = 0.78) {
  const n = 7,
    pos = [],
    indices = [];
  const direction = tip.clone().sub(start).normalize();
  const side = v(1, 0, 0).addScaledVector(direction, -direction.x);
  if (side.lengthSq() < 0.02) side.set(0, 0, 1).addScaledVector(direction, -direction.z);
  side.normalize();
  const tangent = direction.clone().cross(side).normalize();
  for (const [center, radius] of [
    [start, r],
    [bend, r * 0.65],
    [tip, 0.001],
  ]) {
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n;
      const p = center
        .clone()
        .addScaledVector(side, Math.cos(a) * radius)
        .addScaledVector(tangent, Math.sin(a) * radius * widthZ);
      pos.push(p.x, p.y, p.z);
    }
  }
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < n; i++) {
      const a = j * n + i,
        b = j * n + ((i + 1) % n);
      indices.push(a, b, a + n, b, b + n, a + n);
    }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function makeHead(parent, shapes, material, gojo) {
  const h = sculpt(parent, shapes, material),
    skin = gojo ? '#e2bba4' : '#cca68f',
    shadow = gojo ? '#c89385' : '#b78776';
  h.add(
    profile([
      [-0.155, 0.052],
      [-0.12, 0.108],
      [-0.047, 0.141],
      [0.059, 0.156],
      [0.115, 0.135],
      [0.155, 0.08],
    ]),
    0,
    0,
    0,
    1,
    1,
    0.84,
    skin,
  );
  for (const s of [-1, 1]) {
    h.add('ball', s * 0.149, -0.006, -0.007, 0.032, 0.048, 0.028, skin);
    h.add('ball', s * 0.163, -0.004, 0.002, 0.014, 0.022, 0.015, shadow);
  }
  h.add('taper', 0, -0.021, 0.128, 0.022, 0.056, 0.028, skin, 0.22);
  h.add('ball', 0, -0.084, 0.109, 0.041, 0.006, 0.008, shadow);
  if (gojo) {
    h.add(
      profile([
        [-0.014, 0.151],
        [-0.002, 0.162],
        [0.066, 0.163],
        [0.08, 0.154],
      ]),
      0,
      0.004,
      0,
      1,
      1,
      0.86,
      '#151d2f',
    );
    h.add('ball', 0, 0.029, 0.123, 0.145, 0.052, 0.027, '#1a2234');
    for (const s of [-1, 1]) {
      h.add('ball', s * 0.078, 0.016, 0.14, 0.061, 0.012, 0.005, '#29364b', 0, 0, -s * 0.13);
    }
    h.add('ball', 0.01, 0.054, -0.135, 0.044, 0.034, 0.033, '#26354a');
    h.add('taper', -0.024, -0.003, -0.142, 0.025, 0.125, 0.011, '#1b2637', -0.18, -0.15, -0.28);
    h.add('taper', 0.042, 0.002, -0.145, 0.022, 0.105, 0.01, '#28364b', -0.24, 0.1, 0.3);
    h.add('ball', 0, 0.114, -0.011, 0.155, 0.126, 0.137, '#c6d7e1');
    // Swept, overlapping locks make the silhouette legible from the rear camera.
    for (let ring = 0; ring < 2; ring++) {
      const count = ring ? 10 : 15;
      for (let j = 0; j < count; j++) {
        const a = (j * 2 * Math.PI) / count + ring * 0.24;
        const cx = Math.sin(a),
          cz = Math.cos(a),
          t = Math.sin(j * 2.24 + ring);
        const root = v(cx * (ring ? 0.063 : 0.126), ring ? 0.185 : 0.115, cz * (ring ? 0.064 : 0.113) - 0.012);
        const bend = root.clone().add(v(cx * 0.036 + 0.016, 0.056 + 0.012 * t, cz * 0.03 - 0.006));
        const tip = root
          .clone()
          .add(v(cx * (ring ? 0.043 : 0.056) + 0.031, 0.113 + 0.034 * t + (ring ? 0.027 : 0), cz * 0.063 - 0.018));
        h.add(spike(root, bend, tip, ring ? 0.054 : 0.063), 0, 0, 0, 1, 1, 1, ['#f2f4eb', '#d4e1e6', '#e8edef', '#bbcfdc'][j % 4]);
      }
    }
    for (const s of [-1, 1])
      h.add(
        spike(v(s * 0.103, 0.115, 0.08), v(s * 0.137, 0.08, 0.094), v(s * 0.148, 0.04, 0.099), 0.039),
        0,
        0,
        0,
        1,
        1,
        1,
        '#e2eaf0',
      );
  } else {
    h.add('ball', 0, 0.07, -0.035, 0.155, 0.136, 0.12, '#232534');
    h.add('ball', 0, 0.156, -0.097, 0.111, 0.099, 0.108, '#262633');
    h.add('ball', 0, 0.213, -0.115, 0.091, 0.074, 0.078, '#202331');
    h.add('post', 0, 0.169, -0.119, 0.08, 0.016, 0.072, '#ab8759', -0.26);
    for (const s of [-1, 1]) {
      h.add('ball', s * 0.066, 0.014, 0.127, 0.048, 0.014, 0.007, '#e6d4c2', 0, 0, s * 0.12);
      h.add('ball', s * 0.063, 0.013, 0.135, 0.014, 0.012, 0.006, '#342e38');
      h.add('box', s * 0.065, 0.05, 0.125, 0.081, 0.012, 0.011, '#292932', 0, 0, s * 0.12);
      h.add('ball', s * 0.153, -0.057, -0.003, 0.016, 0.018, 0.012, '#c3a063');
    }
    for (let j = 0; j < 9; j++) {
      const a = Math.PI * 0.48 + (j * Math.PI) / 8;
      const x = Math.sin(a) * 0.128,
        z = Math.cos(a) * 0.115;
      h.add(
        spike(v(x, 0.103, z - 0.023), v(x * 1.12, -0.032, z - 0.038), v(x * 1.23, -0.164 - 0.023 * Math.sin(j), z - 0.052), 0.048),
        0,
        0,
        0,
        1,
        1,
        1,
        j % 3 ? '#282736' : '#303143',
      );
    }
    h.add(spike(v(-0.026, 0.15, 0.095), v(-0.101, 0.078, 0.137), v(-0.119, -0.098, 0.128), 0.059), 0, 0, 0, 1, 1, 1, '#272736');
    h.add(spike(v(-0.059, 0.124, 0.11), v(-0.118, 0.004, 0.125), v(-0.097, -0.137, 0.136), 0.032), 0, 0, 0, 1, 1, 1, '#353544');
  }
  h.finish();
}

function makeRacket(shapes, material, gojo) {
  const group = new T.Group();
  group.name = 'Racket';
  const p = sculpt(group, shapes, material),
    frame = gojo ? '#cced59' : '#e5a782';
  const grip = '#e7e6d9',
    shaft = '#263953';
  p.add('post', 0, 0.035, 0, 0.032, 0.2, 0.032, grip);
  for (let i = 0; i < 6; i++) p.add('post', 0, -0.046 + i * 0.028, 0, 0.033, 0.005, 0.033, '#a1aeb0', 0, 0, -0.08);
  p.add('post', 0, 0.165, 0, 0.024, 0.148, 0.024, shaft);
  p.bar(v(0, 0.202, 0), v(-0.116, 0.401, 0), 0.012, frame);
  p.bar(v(0, 0.202, 0), v(0.116, 0.401, 0), 0.012, frame);
  const ring = new T.TorusGeometry(1, 0.066, 6, 38);
  p.add(ring, 0, RACKET_CENTER, 0, 0.18, 0.242, 0.178, frame);
  const r2 = new T.TorusGeometry(1, 0.028, 5, 38);
  p.add(r2, 0, RACKET_CENTER, 0.005, 0.17, 0.232, 0.17, shaft);
  for (let i = -4; i <= 4; i++) {
    const ratio = i / 5,
      x = 0.165 * ratio,
      dy = 0.223 * Math.sqrt(1 - ratio * ratio);
    p.bar(v(x, RACKET_CENTER - dy, 0.003), v(x, RACKET_CENTER + dy, 0.003), 0.0027, '#e1e7d7');
  }
  for (let i = -6; i <= 6; i++) {
    const ratio = i / 7,
      y = RACKET_CENTER + 0.222 * ratio,
      dx = 0.167 * Math.sqrt(1 - ratio * ratio);
    p.bar(v(-dx, y, 0.003), v(dx, y, 0.003), 0.0026, '#d4e6df');
  }
  p.finish();
  return group;
}

function skeleton(root, shapes, material, gojo) {
  const rig = joint(root, 'Procedural player'),
    hips = joint(rig, 'Hips'),
    chest = joint(hips, 'Spine');
  const skin = gojo ? '#e3bfa9' : '#d0a990',
    cloth = gojo ? '#253654' : '#363448',
    deep = gojo ? '#1d2b46' : '#272939';
  const highlight = gojo ? '#465b78' : '#5a5269',
    trim = gojo ? '#90adbe' : '#c59c61';
  const body = sculpt(chest, shapes, material);
  body.add(
    profile([
      [0.86, 0.165],
      [0.89, 0.202],
      [1.01, 0.201],
      [1.19, 0.176],
      [1.38, 0.239],
      [1.47, 0.24],
      [1.51, 0.15],
    ]),
    0,
    0,
    0,
    1,
    1,
    0.68,
    cloth,
  );
  body.add(
    profile([
      [0.87, 0.201],
      [0.895, 0.208],
      [0.932, 0.201],
    ]),
    0,
    0,
    0.002,
    1,
    1,
    0.68,
    deep,
  );
  body.add('post', 0, 1.55, 0, 0.081, 0.19, 0.073, skin);
  body.add(
    profile([
      [1.47, 0.127],
      [1.48, 0.14],
      [1.54, 0.123],
      [1.63, 0.113],
    ]),
    0,
    0,
    -0.018,
    1,
    1,
    0.89,
    deep,
  );
  body.add('box', 0.043, 1.518, 0.105, 0.012, 0.19, 0.01, highlight, 0, 0, -0.32);
  if (gojo) {
    body.add('box', 0.11, 1.35, 0.12, 0.01, 0.235, 0.012, highlight, 0.12, 0, -0.1);
    for (const y of [1.42, 1.35]) body.add('ball', 0.116, y, 0.131, 0.012, 0.012, 0.007, '#b9b186');
    for (const s of [-1, 1]) body.bar(v(s * 0.182, 1.384, -0.115), v(s * 0.046, 1.32, -0.14), 0.007, highlight);
  } else {
    body.bar(v(-0.152, 1.5, 0.084), v(0.15, 1.07, 0.097), 0.027, trim);
    body.bar(v(-0.168, 1.49, 0.064), v(0.13, 1.08, 0.115), 0.012, '#745f50');
    body.add('box', 0, 0.991, 0.002, 0.394, 0.087, 0.261, '#5d5052');
    body.add('box', 0.126, 0.989, 0.135, 0.052, 0.073, 0.024, trim);
    body.bar(v(-0.17, 1.46, -0.091), v(0.146, 1.1, -0.108), 0.021, '#866e57');
  }
  body.finish();
  const head = joint(chest, 'Head', 0, 1.73, 0.007);
  makeHead(head, shapes, material, gojo);
  const arms = [],
    legs = [];
  for (const sign of [-1, 1]) {
    const right = sign === -1,
      side = right ? 'Right' : 'Left';
    const shoulder = joint(chest, side + 'Arm', sign * 0.243, 1.427, 0);
    const elbow = joint(shoulder, side + 'ForeArm', 0, -0.32, 0);
    const hand = joint(elbow, side + 'Hand', 0, -0.315, 0);
    let p = sculpt(shoulder, shapes, material);
    p.add('ball', 0, -0.037, 0, 0.094, 0.106, 0.086, cloth);
    p.add('taper', 0, -0.17, 0, 0.084, 0.285, 0.084, cloth);
    p.add('post', 0, -0.278, 0, 0.084, 0.037, 0.082, deep);
    p.finish();
    p = sculpt(elbow, shapes, material);
    p.add('ball', 0, -0.012, 0, 0.073, 0.078, 0.07, deep);
    p.add('taper', 0, -0.138, 0, 0.068, 0.248, 0.065, cloth);
    p.add('post', 0, -0.255, 0, 0.058, 0.044, 0.058, trim);
    p.add('taper', 0, -0.279, 0, 0.049, 0.067, 0.048, skin);
    p.finish();
    p = sculpt(hand, shapes, material);
    p.add('ball', 0, -0.009, 0, 0.053, 0.073, 0.05, skin);
    p.finish();
    arms.push({ shoulder, elbow, hand });
    const hip = joint(hips, side + 'UpLeg', sign * 0.119, 0.903, 0);
    const knee = joint(hip, side + 'Leg', 0, -0.419, 0);
    const foot = joint(knee, side + 'Foot', 0, -0.381, 0);
    p = sculpt(hip, shapes, material);
    p.add('ball', 0, -0.041, 0, 0.114, 0.125, 0.119, deep);
    p.add('taper', 0, -0.215, 0, gojo ? 0.1 : 0.115, 0.384, 0.103, deep, 0, 0, sign * 0.014);
    p.add('box', sign * 0.089, -0.211, -0.012, 0.017, 0.221, 0.024, highlight, 0.09);
    p.finish();
    p = sculpt(knee, shapes, material);
    p.add('ball', 0, -0.012, 0, 0.085, 0.093, 0.091, deep);
    p.add('taper', 0, -0.188, 0, 0.081, 0.329, 0.074, cloth);
    p.add('post', 0, -0.331, 0, 0.07, 0.054, 0.069, deep);
    p.finish();
    p = sculpt(foot, shapes, material);
    p.add('ball', 0, -0.02, 0.041, 0.08, 0.072, 0.142, gojo ? '#d9e4e4' : '#b5b3ac');
    p.add('ball', 0, -0.059, 0.055, 0.082, 0.036, 0.145, deep);
    p.add('box', sign * 0.068, -0.028, 0.048, 0.014, 0.023, 0.113, gojo ? '#88b8cd' : '#ba854e', 0, 0, sign * 0.16);
    for (let k = 0; k < 3; k++) p.add('box', 0, 0.03 - k * 0.005, 0.032 + k * 0.026, 0.075, 0.009, 0.009, '#f2f1df');
    p.finish();
    legs.push({ hip, knee, foot });
  }
  const racket = makeRacket(shapes, material, gojo);
  arms[0].hand.add(racket);
  return { rig, hips, chest, head, arms, legs, racket };
}

function armIK(arm, goal, pole, racket, tip) {
  const shoulder = arm.shoulder.position,
    direction = goal.clone().sub(shoulder);
  if (direction.lengthSq() < 0.0001) direction.set(0, -0.1, 0.15);
  const length = clamp(direction.length(), 0.055, 0.634);
  direction.normalize();
  const wrist = shoulder.clone().addScaledVector(direction, length);
  const bend = pole.clone().addScaledVector(direction, -pole.dot(direction));
  if (bend.lengthSq() < 0.001) bend.set(0, 0, -1);
  bend.normalize();
  const along = (0.32 ** 2 - 0.315 ** 2 + length ** 2) / (2 * length);
  const height = Math.sqrt(Math.max(0, 0.32 ** 2 - along ** 2));
  const elbow = shoulder.clone().addScaledVector(direction, along).addScaledVector(bend, height);
  const upperQ = new T.Quaternion().setFromUnitVectors(down, elbow.clone().sub(shoulder).normalize());
  const lowerQ = new T.Quaternion().setFromUnitVectors(down, wrist.clone().sub(elbow).normalize());
  arm.shoulder.quaternion.copy(upperQ);
  arm.elbow.quaternion.copy(upperQ).invert().multiply(lowerQ);
  if (!racket) return;
  const y = tip.clone().sub(wrist).normalize();
  let x = y.clone().cross(v(0.08, 0, 1));
  if (x.lengthSq() < 0.0001) x = y.clone().cross(up);
  x.normalize();
  const z = x.clone().cross(y).normalize();
  const faceQ = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z));
  racket.quaternion.copy(lowerQ).invert().multiply(faceQ);
}

export function contactHand(shoulder, tip, reach, bend) {
  const out = tip.clone().sub(shoulder),
    len = out.length();
  out.normalize();
  if (len > RACKET_CENTER + 0.1) {
    return shoulder.clone().addScaledVector(out, clamp(len - RACKET_CENTER, 0.09, reach));
  }
  // Fold the arm at close range, retaining the real grip-to-string distance.
  bend = bend.clone().addScaledVector(out, -bend.dot(out)).normalize();
  const handDist = reach * 0.6;
  const along = clamp((handDist ** 2 + len ** 2 - RACKET_CENTER ** 2) / (2 * Math.max(0.01, len)), -handDist, handDist);
  return shoulder
    .clone()
    .addScaledVector(out, along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, handDist ** 2 - along ** 2)));
}

function updateRig(parts, state, player, index, t, run, stepPhase, hit) {
  const { hips, chest, head, legs, arms, racket } = parts;
  const move = Math.sin(stepPhase) * run,
    ready = player.action === 'ready';
  const swing = ['forehand', 'backhand', 'serve'].includes(player.action);
  const toss = state.phase === 'toss' && state.server === index;
  const age = hit ? Math.max(0, t - hit.at) : Infinity;
  const contact = age < 0.48,
    recover = ease((age - 0.095) / 0.33);
  const inHold = contact ? 1 - recover : 0;
  let hitInRoot = null;
  if (contact) hitInRoot = parts.rig.parent.worldToLocal(v(hit.x, hit.y, hit.z));
  const low = hitInRoot ? clamp(1.03 - hitInRoot.y, 0, 0.66) * inHold : 0;
  const stretch = hitInRoot ? clamp(hitInRoot.y - 2.39, 0, 0.25) * inHold : 0;
  hips.position.y = 0.021 * Math.abs(move) - 0.014 * Number(ready) - low * 0.62 + stretch * 0.9 + 0.008 * Math.sin(t * 2.9);
  chest.position.set(
    hitInRoot ? clamp(hitInRoot.x * 0.3, -0.34, 0.34) * inHold : 0,
    0,
    hitInRoot ? clamp(hitInRoot.z * 0.26, -0.18, 0.31) * inHold : 0,
  );
  hips.position.x = chest.position.x * 0.7;
  hips.position.z = chest.position.z * 0.7;
  chest.position.multiplyScalar(0.3);
  const bh = player.action === 'backhand';
  chest.rotation.y =
    (contact ? (bh ? 1 : -1) * (0.19 * inHold - 0.52 * recover) * Math.max(0, 1 - (age / 0.5) ** 3) : 0) - move * 0.12;
  chest.rotation.x = (ready ? 0.042 : 0) + run * 0.07 + low * 0.23;
  head.rotation.y = -chest.rotation.y * 0.71;
  head.rotation.x = -chest.rotation.x * 0.57;
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1,
      ph = Math.sin(stepPhase + i * Math.PI),
      bend = 0.15 + 2 * Math.acos(clamp(1 - (low * 0.62) / 0.80, 0.0, 1.0)) + (ready ? 0.18 : 0);
    const leg = legs[i];
    leg.hip.rotation.set(-bend * 0.48 + ph * 0.72 * run, 0.0, s * (0.1 + (ready ? 0.045 : 0)));
    leg.knee.rotation.x = bend + run * (0.18 + Math.max(0, -ph) * 0.84);
    leg.foot.rotation.x = -(leg.hip.rotation.x + leg.knee.rotation.x) * 0.78;
  }
  let rw = v(-0.46, 1.13 + move * 0.04, 0.23 - move * 0.16),
    tip = v(-0.66, 1.59, 0.41 - move * 0.11);
  let left = v(0.35, 0.99, 0.14 + move * 0.22);
  if (ready && state.server === index && state.phase === 'ready') left.set(-0.29, 1.32, 0.34);
  else if (ready) left.set(0.16, 1.18, 0.4);
  if (toss) {
    const h = ease((t - player.actionAt) / 0.24);
    left.set(-0.09, 1.37 + h * 0.61, 0.34 - h * 0.17);
    rw.set(-0.44, 1.39 + h * 0.18, -0.17);
    tip.set(-0.63, 1.76 + h * 0.06, -0.42);
  } else if (!contact && state.phase === 'rally' && state.lastHit !== index && state.ball) {
    const anticipation = clamp(1 - Math.abs(state.ball.z - player.z) / 6.4, 0, 1);
    const rel = (state.ball.x - player.x) * (index === 0 ? -1 : 1);
    rw.x -= 0.09 * anticipation;
    tip.x += Math.sign(rel || -1) * 0.29 * anticipation;
    tip.z -= 0.48 * anticipation;
    rw.y += 0.17 * anticipation;
  }
  if (contact) {
    const hitInChest = chest.worldToLocal(v(hit.x, hit.y, hit.z));
    // The handle is at the physical hand. The string-bed center lies .59 m farther.
    const shoulder = arms[0].shoulder.position;
    const extension = hitInChest.clone().sub(shoulder);
    const extra = extension.length() - 0.633 - RACKET_CENTER;
    if (extra > 0) {
      // A wide, low return needs a step into the stroke as well as a bent elbow.
      extension.setLength((extra + 0.003) * inHold).applyQuaternion(chest.quaternion);
      hips.position.x += extension.x * 0.8;
      hips.position.z += extension.z * 0.8;
      chest.position.x += extension.x * 0.2;
      chest.position.z += extension.z * 0.2;
      chest.position.y += extension.y;
      chest.worldToLocal(hitInChest.set(hit.x, hit.y, hit.z));
    }
    const wrist = contactHand(shoulder, hitInChest, 0.633, v(-0.75, -0.51, -0.31));
    const serving = hit.action === 'serve';
    const followW = bh ? v(-0.5, 1.48, 0.27) : v(0.24, 1.49, 0.32);
    const followT = bh ? v(-0.92, 1.72, 0.05) : v(0.62, 1.83, 0.12);
    if (serving) {
      followW.set(0.01, 1.12, 0.46);
      followT.set(0.25, 0.71, 0.81);
    }
    rw.copy(wrist).lerp(followW, recover);
    tip.copy(hitInChest).lerp(followT, recover);
    if (bh) left.copy(rw).add(v(0.07, -0.028, 0));
    else left.set(0.43, 1.21, 0.2 - recover * 0.31);
  } else if (swing && t - player.actionAt < 0.43 && !toss) {
    rw.y += 0.09;
    tip.z += 0.12;
  }
  armIK(arms[0], rw, v(-1, -0.2, -0.38), racket, tip);
  armIK(arms[1], left, v(1, -0.2, -0.38));
}

export function createPlayer(scene, shapes, index) {
  const root = new T.Group();
  root.name = index === 0 ? '五条悟' : '夏油杰';
  root.rotation.y = index === 0 ? Math.PI : 0;
  scene.add(root);
  const mat = new T.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.76, metalness: 0.025 });
  const parts = skeleton(root, shapes, mat, index === 0);
  let previous = null,
    stride = 0,
    run = 0,
    hit = null,
    model = null;
  function render(state, player, dt) {
    root.position.set(player.x, 0, player.z);
    const opponent = state.players[1 - index];
    if (Number.isFinite(opponent?.x) && Number.isFinite(opponent?.z)) {
      root.rotation.y = Math.atan2(opponent.x - player.x, opponent.z - player.z);
    }
    root.updateMatrixWorld(true);
    const delta = previous ? Math.hypot(player.x - previous.x, player.z - previous.z) : 0;
    previous = { x: player.x, z: player.z };
    const moving = player.action === 'run' || (delta > 0.001 && delta < 1.6);
    run = T.MathUtils.damp(run, moving ? 1 : 0, 15, dt);
    stride += dt * (7.5 + run * 5.0);
    const events = state.events ?? [state.event];
    for (const event of events) {
      if (event?.type === 'hit' && event.side === index && (!hit || event.id > hit.id || event.at > hit.at)) {
        hit = event;
      }
    }
    if (hit && (state.time < hit.at - 0.02 || state.time - hit.at > 0.65)) hit = null;
    if (model) model.render(state, player, dt, hit);
    else updateRig(parts, state, player, index, state.time, run, stride, hit);
    root.updateMatrixWorld(true);
  }
  function useModel(replacement) {
    parts.rig.visible = false;
    model = replacement;
  }
  return {
    root,
    parts,
    render,
    useModel,
    get model() {
      return model;
    },
  };
}
