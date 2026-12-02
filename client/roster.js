import * as T from 'three';
import { disposeTree } from './mesh-kit.js';
import { contactHand, RACKET_CENTER } from './players.js';

const clipNames = {
  idle: ['idle', 'breathingidle'],
  run: ['run', 'running', 'jog', 'walk'],
  ready: ['ready', 'prepare', 'readyidle'],
  serve: ['serve', 'service'],
  forehand: ['forehand'],
  backhand: ['backhand'],
};
const cleanName = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
let rosterPromise;

function manifest() {
  if (!rosterPromise) {
    rosterPromise = fetch('/models/roster.json')
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  return rosterPromise;
}

function normalized(entry) {
  if (typeof entry === 'string') return { url: entry };
  return entry?.url ? entry : null;
}

function findClips(clips, aliases = {}) {
  const found = {};
  for (const [pose, possible] of Object.entries(clipNames)) {
    found[pose] =
      clips.find((c) => c.name === aliases[pose]) ??
      clips.find((c) => possible.includes(cleanName(c.name))) ??
      clips.find((c) => possible.some((a) => cleanName(c.name).endsWith(a)));
  }
  return found;
}

function fitModel(object, height, entry) {
  const group = new T.Group();
  group.add(object);
  object.rotation.y += entry.facing ?? 0;
  let box = new T.Box3().setFromObject(group);
  const size = box.max.y - box.min.y;
  if (!Number.isFinite(size) || size < 0.00001) return null;
  group.scale.setScalar((height / size) * (entry.scale || 1));
  group.updateMatrixWorld(true);
  box = new T.Box3().setFromObject(group);
  const midpoint = box.getCenter(new T.Vector3());
  group.position.set(-midpoint.x, -box.min.y, -midpoint.z);
  return group;
}

const positionOf = (node) => node.getWorldPosition(new T.Vector3());

function pointBone(bone, child, goal, weight) {
  const origin = positionOf(bone);
  const from = positionOf(child).sub(origin).normalize(),
    to = goal.clone().sub(origin).normalize();
  if (!from.lengthSq() || !to.lengthSq()) return;
  const world = new T.Quaternion().setFromUnitVectors(from, to).multiply(bone.getWorldQuaternion(new T.Quaternion()));
  const local = bone.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(world);
  bone.quaternion.slerp(local, weight);
  bone.updateWorldMatrix(false, true);
}

function armChain(source, socket) {
  const nodes = [];
  source.traverse((n) => {
    if (n.isBone) nodes.push(n);
  });
  const named = (suffix) => nodes.find((n) => suffix.test(cleanName(n.name)));
  const hand = named(/(?:righthand|handr|rwrist|wristr)$/) ?? (socket.isBone ? socket : socket.parent);
  const elbow = named(/(?:rightforearm|rightlowerarm|forearmr|lowerarmr)$/) ?? hand?.parent;
  const shoulder = named(/(?:rightarm|rightupperarm|upperarmr)$/) ?? elbow?.parent;
  const spine = named(/(?:spine|spine1)$/) ?? named(/(?:spine2|chest|upperchest)$/);
  const hips = named(/(?:hips|pelvis)$/);
  return hand?.isBone && elbow?.isBone && shoulder?.isBone ? { elbow, shoulder, spine, hips } : null;
}

function contactPose(source, socket, chain, tip, weight) {
  if (!chain) return [];
  const { elbow, shoulder, spine, hips } = chain;
  const saved = [shoulder, elbow, spine, hips].filter(Boolean).map((bone) => ({
    bone,
    position: bone.position.clone(),
    quaternion: bone.quaternion.clone(),
  }));
  let start = positionOf(shoulder),
    mid = positionOf(elbow);
  // Measure to the palm socket, including its offset relative to the wrist bone.
  const lenA = start.distanceTo(mid),
    lenB = mid.distanceTo(positionOf(socket)),
    reach = lenA + lenB;
  if (lenA < 0.02 || lenB < 0.02) return [];
  let over = start.distanceTo(tip) - reach - RACKET_CENTER;
  if (spine && over > 0) {
    // Lean from the waist, then step into the remaining reach. The server has
    // already restricted this contact to the player's playable racket envelope.
    const waist = positionOf(spine);
    const lean = start.clone().sub(waist).angleTo(tip.clone().sub(waist));
    if (lean > 0.001) pointBone(spine, shoulder, tip, Math.min(1, 0.53 / lean) * weight);
    start = positionOf(shoulder);
    over = start.distanceTo(tip) - reach - RACKET_CENTER;
    if (over > 0) {
      const shift = tip.clone().sub(start).setLength((over + 0.008) * weight);
      if (hips) {
        const step = new T.Vector3(shift.x * 0.8, shift.y * 0.52, shift.z * 0.8);
        hips.position.copy(hips.parent.worldToLocal(positionOf(hips).add(step)));
        hips.updateWorldMatrix(false, true);
        shift.sub(step);
      }
      spine.position.copy(spine.parent.worldToLocal(positionOf(spine).add(shift)));
      spine.updateWorldMatrix(false, true);
    }
    start = positionOf(shoulder);
    mid = positionOf(elbow);
  }
  const goal = contactHand(start, tip, reach * 0.998, mid.clone().sub(start));
  const line = goal.clone().sub(start);
  const len = T.MathUtils.clamp(line.length(), Math.abs(lenA - lenB) + 0.002, reach - 0.001);
  line.normalize();
  let bend = mid.clone().sub(start);
  bend.addScaledVector(line, -bend.dot(line));
  if (bend.lengthSq() < 0.000001) {
    bend = new T.Vector3(-0.6, -0.2, -0.7).applyQuaternion(source.getWorldQuaternion(new T.Quaternion()));
    bend.addScaledVector(line, -bend.dot(line));
  }
  bend.normalize();
  const along = (lenA ** 2 - lenB ** 2 + len ** 2) / (2 * len);
  const targetElbow = start
    .clone()
    .addScaledVector(line, along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, lenA ** 2 - along ** 2)));
  pointBone(shoulder, elbow, targetElbow, weight);
  pointBone(elbow, socket, goal, weight);
  return saved;
}

function bindPlayer(asset, entry, player) {
  const source = asset.scene,
    allClips = findClips(asset.animations, entry.clips);
  let hasSkin = false,
    socket = null;
  const socketNames = ['racketsocketr', 'racketsocket'];
  if (entry.racketSocket) socketNames.unshift(cleanName(entry.racketSocket));
  source.traverse((node) => {
    hasSkin ||= node.isSkinnedMesh;
    // GLTFLoader normalizes punctuation in node names used by animation tracks.
    if (socketNames.includes(cleanName(node.name))) socket = node;
  });
  if (!socket) {
    source.traverse((node) => {
      if (!socket && node.isBone && /(?:righthand|handr|rwrist|wristr)$/.test(cleanName(node.name))) socket = node;
    });
  }
  if (!hasSkin || !socket || Object.values(allClips).some((c) => !c)) return false;
  const chain = armChain(source, socket);
  const group = fitModel(source, 1.97, entry);
  if (!group) return false;
  group.name = 'Animated GLB';
  player.root.add(group);
  player.root.updateMatrixWorld(true);
  const racket = player.parts.racket.clone(true);
  socket.add(racket);
  const gripScale = socket.getWorldScale(new T.Vector3());
  racket.scale.set(1 / gripScale.x, 1 / gripScale.y, 1 / gripScale.z);
  const tilt = Array.isArray(entry.racketRotation) ? entry.racketRotation : [0, 0, 0];
  const gripQ = new T.Quaternion().setFromEuler(new T.Euler(...tilt));
  racket.quaternion.copy(gripQ);
  const mixer = new T.AnimationMixer(source),
    actions = {};
  for (const [key, clip] of Object.entries(allClips)) {
    const a = mixer.clipAction(clip);
    if (['serve', 'forehand', 'backhand'].includes(key)) {
      a.clampWhenFinished = true;
      a.setLoop(T.LoopOnce, 1);
    }
    actions[key] = a;
  }
  let lastPose = '',
    actionAt = -1,
    adjusted = [];
  const replacement = {
    group,
    mixer,
    render(state, p, dt, hit) {
      for (const { bone, position, quaternion } of adjusted) {
        bone.position.copy(position);
        bone.quaternion.copy(quaternion);
      }
      adjusted = [];
      const name = actions[p.action] ? p.action : 'idle',
        action = actions[name];
      const stroke = ['serve', 'forehand', 'backhand'].includes(name);
      if (name !== lastPose || (stroke && actionAt !== p.actionAt)) {
        if (lastPose) actions[lastPose].fadeOut(0.075);
        action.reset().fadeIn(0.075).play();
        actionAt = p.actionAt;
        lastPose = name;
      }
      mixer.update(dt);
      racket.quaternion.copy(gripQ);
      if (hit && state.time - hit.at < 0.18) {
        const worldTip = new T.Vector3(hit.x, hit.y, hit.z);
        const weight = 1 - T.MathUtils.smoothstep(state.time - hit.at, 0.085, 0.18);
        adjusted = contactPose(source, socket, chain, worldTip, weight);
        socket.updateWorldMatrix(true, false);
        const tip = socket.worldToLocal(worldTip).normalize();
        if (tip.lengthSq() > 0.1)
          racket.quaternion.slerp(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), tip), weight);
      }
    },
  };
  player.useModel(replacement);
  return true;
}

function bindFrontRow(asset, entry, stadium, scene) {
  const { featureGroup, featureSeats } = stadium;
  if (!featureSeats.length) return false;
  const model = fitModel(asset.scene, 1.06, entry);
  if (!model) return false;
  model.updateMatrixWorld(true);
  let triangles = 0;
  model.traverse((node) => {
    if (node.isMesh) triangles += (node.geometry.index?.count ?? node.geometry.attributes.position.count) / 3;
  });
  if (!triangles) return false;
  // Nearby spectators can use an artist mesh; distant seats keep the low-detail model.
  const count = Math.min(featureSeats.length, Math.max(1, Math.floor(160000 / triangles)));
  const seats = Array.from({ length: count }, (_, i) => featureSeats[Math.floor((i * featureSeats.length) / count)]);
  const transform = new T.Object3D();
  // The spectators keep their authored seated pose. Bake it once so a complete
  // row shares one draw per artist mesh, including source files with bones.
  const originals = new Set(),
    vertex = new T.Vector3();
  model.traverse((node) => {
    if (!node.isMesh) return;
    const geometry = node.geometry.clone();
    if (node.isSkinnedMesh || node.morphTargetInfluences?.some(Boolean)) {
      node.skeleton?.update();
      const pos = new Float32Array(geometry.attributes.position.count * 3);
      for (let i = 0; i < pos.length / 3; i++) node.getVertexPosition(i, vertex).toArray(pos, i * 3);
      geometry.setAttribute('position', new T.BufferAttribute(pos, 3));
      geometry.morphAttributes = {};
      geometry.deleteAttribute('skinIndex');
      geometry.deleteAttribute('skinWeight');
      geometry.computeVertexNormals();
    }
    geometry.applyMatrix4(node.matrixWorld);
    const crowd = new T.InstancedMesh(geometry, node.material, count);
    for (let i = 0; i < count; i++) {
      const place = seats[i];
      transform.position.set(place.x, place.y, place.z);
      transform.rotation.y = place.angle;
      transform.updateMatrix();
      crowd.setMatrixAt(i, transform.matrix);
    }
    crowd.computeBoundingSphere();
    scene.add(crowd);
    originals.add(node.geometry);
    node.skeleton?.dispose();
  });
  for (const g of originals) g.dispose();
  if (count === featureSeats.length) featureGroup.visible = false;
  else {
    const matrix = new T.Matrix4(),
      pos = new T.Vector3();
    featureGroup.traverse((mesh) => {
      if (!mesh.isInstancedMesh) return;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        pos.setFromMatrixPosition(matrix);
        if (seats.some((seat) => Math.hypot(seat.x - pos.x, seat.z - pos.z) < 0.49)) mesh.setMatrixAt(i, matrix.makeScale(0, 0, 0));
      }
      mesh.instanceMatrix.needsUpdate = true;
    });
  }
  return true;
}

export async function loadRoster(players, stadium, scene, isDisposed) {
  const data = await manifest();
  if (isDisposed()) return;
  const entries = ['gojo', 'geto', 'itadori'].map((key) => normalized(data?.[key]));
  if (!entries.some(Boolean)) return;
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  let draco;
  if (data.dracoPath) {
    const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
    draco = new DRACOLoader();
    draco.setDecoderPath(data.dracoPath);
    loader.setDRACOLoader(draco);
  }
  await Promise.all(
    entries.map(async (entry, i) => {
      if (!entry || isDisposed()) return;
      try {
        const asset = await loader.loadAsync(entry.url);
        if (isDisposed()) {
          disposeTree(asset.scene);
          return;
        }
        const used = i < 2 ? bindPlayer(asset, entry, players[i]) : bindFrontRow(asset, entry, stadium, scene);
        if (!used) disposeTree(asset.scene);
      } catch (error) {
        console.warn('角色资源加载失败，继续使用程序化角色', entry.url, error.message);
      }
    }),
  );
  draco?.dispose();
}
