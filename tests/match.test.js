import test from 'node:test';
import assert from 'node:assert/strict';
import { COURT, STEP } from '../shared/court.js';
import { createMatch, stepMatch, applyInput, publicState } from '../server/match.js';
import { createScore, scorePoint } from '../server/scoring.js';

const make = (mode = 'online') => createMatch({ mode, games: 3, difficulty: 'beginner' }, 7241);

function advance(match, seconds) {
  for (let i = 0; i < Math.ceil(seconds / STEP); i++) stepMatch(match, STEP);
}

function until(match, predicate, limit = 200) {
  for (let i = 0; i < limit && !predicate(match); i++) stepMatch(match, STEP);
  assert.ok(predicate(match), JSON.stringify(publicState(match)));
}

function hit(match, side, aim = 0, shot = 'normal') {
  applyInput(match, side, { type: 'hit', shot, aim });
}

function serve(match, aim = 0) {
  hit(match, match.server);
  advance(match, .36);
  hit(match, match.server, aim);
  assert.equal(match.phase, 'rally');
}

test('40, deuce and advantage require a two-point margin', () => {
  const score = createScore();
  let server = 0;
  for (let i = 0; i < 3; i++) scorePoint(score, 0, server, 3);
  assert.deepEqual(score.labels, ['40', '0']);
  for (let i = 0; i < 3; i++) scorePoint(score, 1, server, 3);
  assert.deepEqual(score.labels, ['平分', '平分']);
  scorePoint(score, 0, server, 3);
  assert.deepEqual(score.labels, ['AD', '40']);
  scorePoint(score, 1, server, 3);
  assert.deepEqual(score.labels, ['平分', '平分']);
  scorePoint(score, 1, server, 3);
  server = scorePoint(score, 1, server, 3).server;
  assert.deepEqual(score.games, [0, 1]);
  assert.deepEqual(score.labels, ['0', '0']);
  assert.equal(server, 1);
});

for (const length of [3, 6]) {
  test(`${length}-game set starts a rotating seven-point tiebreak at a tie`, () => {
    const score = createScore();
    let server = 0;
    for (let game = 0; game < 2 * length; game++) {
      for (let p = 0; p < 4; p++) {
        const result = scorePoint(score, game % 2, server, length);
        assert.equal(result.winner, null);
        server = result.server;
      }
    }
    assert.equal(score.tiebreak, true);
    const first = server;
    for (let point = 0; point < 12; point++) {
      const result = scorePoint(score, point % 2, server, length);
      assert.equal(result.winner, null);
      server = result.server;
      assert.equal(server, first ^ (Math.floor((point + 2) / 2) % 2));
    }
    assert.equal(scorePoint(score, 0, server, length).winner, null);
    assert.equal(scorePoint(score, 0, server, length).winner, 0);
    assert.deepEqual(score.games, [length + 1, length]);
  });
}

test('legal movement, finite bounds and immediate release hold on both ends', () => {
  const match = make();
  for (const side of [0, 1]) {
    const sign = side ? -1 : 1;
    const p = match.players[side];
    const start = { x: p.x, z: p.z };
    applyInput(match, side, { type: 'drag', x: NaN, z: 0 });
    advance(match, .15);
    assert.deepEqual({ x: p.x, z: p.z }, start);
    applyInput(match, side, { type: 'drag', x: 100, z: sign * -100 });
    advance(match, 1);
    assert.equal(p.x, COURT.playerX);
    assert.equal(p.z, sign * COURT.playerNear);
    applyInput(match, side, { type: 'move', x: -1, z: sign });
    advance(match, .1);
    assert.equal(p.action, 'run');
    applyInput(match, side, { type: 'stop' });
    const stopped = { x: p.x, z: p.z };
    advance(match, 1);
    assert.deepEqual({ x: p.x, z: p.z }, stopped);
  }
});

test('a serve needs two timed presses; an abandoned toss can be repeated', () => {
  const match = make();
  hit(match, 1);
  assert.equal(match.phase, 'ready');
  hit(match, 0);
  hit(match, 0);
  assert.equal(match.phase, 'toss');
  until(match, m => m.phase === 'ready');
  assert.deepEqual(match.score.points, [0, 0]);
  serve(match);
  assert.equal(match.ball.vz < 0, true);
  assert.ok(match.event.y > 1.75);
  assert.equal(match.event.type, 'hit');
  const contact = { ...match.ball };
  advance(match, STEP);
  assert.deepEqual(match.ball, contact);
  until(match, m => m.events.some(e => e.type === 'bounce'));
  const bounce = match.events.find(e => e.type === 'bounce');
  assert.ok(bounce.z >= -COURT.serviceLine && bounce.z < 0);
  assert.ok(bounce.x < 0 && bounce.x >= -COURT.halfWidth);
  until(match, m => m.phase === 'point');
  assert.deepEqual(match.score.points, [1, 0]);
  assert.match(match.reason, /二次落地/);
});

test('a short input buffer can meet a nearby incoming ball, a remote player cannot', () => {
  const match = make();
  serve(match);
  hit(match, 1);
  advance(match, .38);
  assert.equal(match.lastHit, 0);
  until(match, m => m.events.some(e => e.type === 'bounce'));
  const { ball } = match;
  const intercept = { x: ball.x + ball.vx * .27, z: ball.z + ball.vz * .27 - .34 };
  applyInput(match, 1, { type: 'drag', ...intercept });
  until(match, m => Math.abs(m.ball.z - m.players[1].z) < 2.75);
  hit(match, 1, .8);
  assert.equal(match.lastHit, 0);
  until(match, m => m.lastHit === 1, 9);
  assert.equal(match.phase, 'rally');
  const event = match.event;
  const p = match.players[1];
  assert.equal(event.type, 'hit');
  assert.ok(Math.hypot(event.x - p.x, event.z - p.z) <= 1.48);
  assert.ok(event.y >= .16 && event.y <= 2.4);
  assert.ok(match.ball.vz > 0);
});

test('practice serves repeated catchable feeds and records landed legal returns', () => {
  const match = make('training');
  until(match, m => m.phase === 'rally');
  assert.equal(match.lastHit, 1);
  for (let i = 0; i < 400 && match.training.returns < 1; i++) {
    const b = match.ball;
    if (match.lastHit === 1 && b.z > 1 && match.phase === 'rally') {
      applyInput(match, 0, { type: 'drag', x: b.x, z: 7.4 });
      if (i % 3 === 0) hit(match, 0, 0);
    }
    stepMatch(match);
  }
  assert.equal(match.training.returns, 1);
  assert.equal(match.training.best, 1);
  until(match, m => m.training.feeds >= 2);
  assert.deepEqual(match.score.games, [0, 0]);
});

test('a legal baseline player beats the beginner by aiming at the open side', () => {
  const match = make('quick');
  let returns = 0;
  for (let i = 0; i < 13000 && match.phase !== 'over'; i++) {
    const b = match.ball;
    const aim = match.players[1].x >= 0 ? -.96 : .96;
    if (match.server === 0 && match.phase === 'ready') hit(match, 0);
    if (match.server === 0 && match.phase === 'toss' && b.y > 2.1) hit(match, 0, aim);
    if (match.lastHit === 1 && b.vz > 0 && match.phase === 'rally') {
      const z = 9.6;
      const x = b.x + b.vx * Math.max(0, (z - b.z) / b.vz);
      applyInput(match, 0, { type: 'drag', x, z });
      if (i % 3 === 0) hit(match, 0, aim, 'power');
    }
    const before = match.lastHit;
    stepMatch(match, STEP);
    if (before === 1 && match.lastHit === 0) returns++;
  }
  assert.equal(match.phase, 'over', JSON.stringify(publicState(match)));
  assert.equal(match.winner, 0);
  assert.ok(returns > 0);
  assert.ok(match.score.games[0] >= 3);
});

test('match resumes deterministically from its serialized authoritative state', () => {
  const match = make('quick');
  serve(match, .7);
  advance(match, .4);
  const restored = JSON.parse(JSON.stringify(match));
  advance(match, 5);
  advance(restored, 5);
  assert.deepEqual(publicState(restored), publicState(match));
  assert.equal('controls' in publicState(match), false);
});

test('late power serves can fault; a double fault awards the receiver a point', () => {
  const match = make();
  for (const attempt of [1, 2]) {
    hit(match, 0);
    until(match, m => m.ball.vy < -2 && m.ball.y < 2.03 && m.phase === 'toss');
    hit(match, 0, 1, 'power');
    assert.equal(match.phase, 'rally');
    until(match, m => m.phase === 'point');
    if (attempt === 1) {
      assert.equal(match.serveAttempt, 2);
      assert.deepEqual(match.score.points, [0, 0]);
      until(match, m => m.phase === 'ready');
    }
  }
  assert.deepEqual(match.score.points, [0, 1]);
  assert.equal(match.reason, '双误');
});

test('a clipped tape serve landing inside the box is replayed on the same attempt', () => {
  const match = make();
  serve(match);
  // A restored second serve is approaching the net tape just above it.
  Object.assign(match, { serveAttempt: 2, holdUntil: 0 });
  Object.assign(match.ball, { x: -.2, y: .957, z: .10, vx: -1.4, vy: 1, vz: -11 });
  until(match, m => m.phase === 'point');
  assert.ok(match.events.some(e => e.type === 'net'));
  assert.equal(match.event.type, 'let');
  assert.equal(match.serveAttempt, 2);
  assert.deepEqual(match.score.points, [0, 0]);
});

test('a restored rally handles net, first-bounce outside and two-bounce outcomes', () => {
  const match = make();
  serve(match);
  match.service = false;
  match.holdUntil = 0;
  for (const [ball, event, winner] of [
    [{ x: 0, y: .42, z: .15, vx: 0, vy: .2, vz: -14 }, 'net', 1],
    [{ x: 4.6, y: .09, z: -7, vx: 0, vy: -3, vz: -5 }, 'bounce', 1],
    [{ x: 3.0, y: .09, z: -7, vx: 0, vy: -3, vz: -5 }, 'bounce', 0],
  ]) {
    const restored = structuredClone(match);
    Object.assign(restored.ball, ball);
    until(restored, m => m.phase === 'point');
    assert.ok(restored.events.some(e => e.type === event));
    assert.equal(restored.pointWinner, winner);
  }
});

test('five tour rounds can be won using legal movement, timing and aimed returns', () => {
  const match = make('tour');
  const completed = [];
  for (let i = 0; i < 125000 && match.phase !== 'over'; i++) {
    const b = match.ball;
    const aim = match.players[1].x > 0 ? -.96 : .96;
    if (match.phase === 'round') {
      completed.push(match.round);
      assert.equal(match.winner, 0);
      applyInput(match, 0, { type: 'next' });
    }
    if (match.server === 0 && match.phase === 'ready') hit(match, 0);
    if (match.server === 0 && match.phase === 'toss' && b.y > 2.1) hit(match, 0, aim);
    if (match.phase === 'rally' && match.lastHit === 1 && b.vz > 0) {
      // Let a visibly long or wide ball land instead of volleying it back into play.
      const landing = (b.vy + Math.sqrt(Math.max(0, b.vy ** 2 + 26 * (b.y - .055)))) / 13;
      if (match.bounces || (Math.abs(b.x + b.vx * landing) < 4.16 && b.z + b.vz * landing < 11.94)) {
        const z = 9.6;
        const x = b.x + b.vx * Math.max(0, (z - b.z) / b.vz);
        applyInput(match, 0, { type: 'drag', x, z });
        if (i % 3 === 0) hit(match, 0, aim, 'normal');
      }
    }
    stepMatch(match);
  }
  assert.equal(match.phase, 'over');
  assert.equal(match.winner, 0);
  assert.equal(match.round, 5);
  assert.deepEqual(completed, [1, 2, 3, 4]);
});

test('four legal strokes change flight speed, height and depth from the same contact', () => {
  const incoming = make('training');
  until(incoming, m => m.phase === 'rally');
  applyInput(incoming, 0, { type: 'drag', x: -2.1, z: 6.1 });
  until(incoming, m => m.ball.z > 5.8);
  const result = {};
  for (const shot of ['normal', 'power', 'slice', 'lob']) {
    const match = structuredClone(incoming);
    hit(match, 0, .6, shot);
    assert.equal(match.event.type, 'hit');
    assert.equal(match.lastHit, 0);
    assert.equal(match.event.action, 'forehand');
    const { vx, vz, vy } = match.ball;
    until(match, m => m.phase === 'point');
    const bounce = match.events.findLast(e => e.type === 'bounce');
    result[shot] = { speed: Math.hypot(vx, vz), lift: vy, depth: -bounce.z };
  }
  assert.ok(result.power.speed > result.normal.speed);
  assert.ok(result.lob.lift > result.normal.lift && result.normal.lift > result.slice.lift);
  assert.ok(result.slice.depth < result.normal.depth && result.power.depth > result.normal.depth);
});

test('a drag and release between server ticks finishes at the last legal pointer position', () => {
  const match = make();
  applyInput(match, 0, { type: 'drag', x: -3.8, z: 7.1 });
  applyInput(match, 0, { type: 'stop' });
  for (let i = 0; i < 5; i++) {
    stepMatch(match);
    assert.equal(match.players[0].x, -3.8);
    assert.equal(match.players[0].z, 7.1);
  }
});
