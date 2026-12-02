import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPlayer, RACKET_CENTER } from '../client/players.js';
import { makeShapes, disposeTree } from '../client/mesh-kit.js';

test('players turn to face each other across the net and move their limbs when running', () => {
  const scene = new THREE.Scene();
  const shapes = makeShapes();
  const actors = [0, 1].map(side => createPlayer(scene, shapes, side));
  const state = {
    time: 1, phase: 'rally', events: [], ball: {x: 0, y: 1, z: 0},
    players: [{ x: -4.2, z: 2.0, action: 'run', actionAt: 1 }, { x: 4.9, z: -1.5, action: 'run', actionAt: 1 }],
  };
  const rightLeg = actors[0].parts.legs[0].hip;
  const leftArm = actors[0].parts.arms[1].elbow;
  const initialLeg = rightLeg.quaternion.clone(), initialArm = leftArm.quaternion.clone();
  for (let step = 0; step < 15; step++) {
    state.time += 1 / 60;
    actors.forEach((actor, i) => actor.render(state, state.players[i], 1 / 60));
  }
  actors.forEach((actor, i) => {
    const towardsOpponent = actors[1 - i].root.position.clone().sub(actor.root.position).normalize();
    assert.ok(actor.root.getWorldDirection(new THREE.Vector3()).dot(towardsOpponent) > 0.99999);
  });
  assert.ok(rightLeg.quaternion.angleTo(initialLeg) > 0.1);
  assert.ok(leftArm.quaternion.angleTo(initialArm) > 0.1);
  disposeTree(scene);
});

test('the racket string bed reaches serves and high, low, and wide returns on both halves', () => {
  const scene = new THREE.Scene();
  const shapes = makeShapes();
  const actors = [0, 1].map(side => createPlayer(scene, shapes, side));
  const samples = [
    ['serve', 0.35, 2.43, 0.37], ['forehand', 0.90, 1.18, 0.23],
    ['backhand', -0.92, 1.27, 0.29], ['forehand', 0.85, 0.35, 0.30],
    ['backhand', -1.22, 0.16, 0.20], ['backhand', -0.85, 2.24, 0.42],
  ];
  for (const [side, actor] of actors.entries()) {
    const sign = side === 0 ? 1 : -1;
    for (const [i, [action, dx, y, forward]] of samples.entries()) {
      const player = { x: -4, z: 1.5 * sign, action, actionAt: i + 1 };
      const opponent = { x: 4, z: -1.4 * sign };
      const event = { type: 'hit', id: i + 1, at: i + 1, side, action, x: player.x + dx * sign, y, z: player.z - forward * sign };
      const state = {time: event.at, players: side ? [opponent, player] : [player, opponent], phase: 'rally', events: [event], ball: event};
      actor.render(state, player, 1 / 30);
      const strings = actor.parts.racket.localToWorld(new THREE.Vector3(0, RACKET_CENTER, 0));
      const contact = new THREE.Vector3(event.x, event.y, event.z);
      assert.ok(strings.distanceTo(contact) < 0.055, action + ' missed the ball');
    }
  }
  disposeTree(scene);
});
