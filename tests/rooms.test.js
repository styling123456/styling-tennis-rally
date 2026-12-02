import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { WebSocket } from 'ws';
import { startServer } from '../server/index.js';
import { createMatch } from '../server/match.js';

const local = { port: 0, host: '127.0.0.1', store: null };
const online = { mode: 'online', games: 3, difficulty: 'beginner', surface: 'hard' };

async function client(server) {
  const socket = new WebSocket(`ws://127.0.0.1:${server.address().port}/ws`);
  const messages = [];
  const waiters = new Set();
  socket.on('message', raw => {
    messages.push(JSON.parse(raw));
    for (const check of waiters) check();
  });
  await once(socket, 'open');
  return {
    socket, messages,
    send(data) { socket.send(JSON.stringify(data)); },
    read(predicate, from = 0) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error('Timed out waiting for a game message'));
        }, 6000);
        function check() {
          for (; from < messages.length; from++) {
            if (!predicate(messages[from])) continue;
            clearTimeout(timer);
            waiters.delete(check);
            resolve(messages[from]);
            return;
          }
        }
        waiters.add(check);
        check();
      });
    },
  };
}

const isState = check => m => m.type === 'state' && check(m.state, m.room);
const isError = code => m => m.type === 'error' && m.code === code;
async function openPair(server) {
  const host = await client(server);
  host.send({ type: 'create', settings: online });
  const hostWelcome = await host.read(m => m.type === 'welcome');
  host.send({ type: 'ready' });
  const guest = await client(server);
  guest.send({ type: 'join', code: hostWelcome.code });
  const guestWelcome = await guest.read(m => m.type === 'welcome');
  guest.send({ type: 'ready' });
  await host.read(isState((s, r) => !r.paused));
  return { host, guest, hostWelcome, guestWelcome };
}

test('the online clock and inputs wait for a readiness acknowledgement from each bound seat', async t => {
  const game = await startServer(local);
  t.after(() => game.close());
  const a = await client(game.server), b = await client(game.server);
  a.send({ type: 'create', settings: online });
  const seat = await a.read(m => m.type === 'welcome');
  b.send({ type: 'join', code: seat.code });
  const together = await a.read(isState((s,r) => r.connected.every(Boolean)));
  assert.equal(together.room.paused, true);
  assert.equal(together.room.loading, true);
  const mark = a.messages.length;
  a.send({ type: 'ready' });
  a.send({ type: 'input', input: { type: 'hit' } });
  const waiting = await a.read(isState((s,r) => r.loading), mark);
  assert.equal(waiting.state.phase, 'ready');
  // Inputs and clock stay frozen even though both WebSockets are open.
  await new Promise(resolve => setTimeout(resolve, 105));
  b.send({ type: 'ready' });
  const released = await a.read(isState((s,r) => !r.paused));
  assert.equal(released.state.time, together.state.time);
  assert.equal(released.state.phase, 'ready');
  a.send({ type: 'input', input: { type: 'hit' } });
  await b.read(isState(s => s.phase === 'toss'));
});

test('same-port no-Redis service synchronizes a legal serve, trajectory and point', async t => {
  const game = await startServer(local);
  t.after(() => game.close());
  const health = await fetch(`http://127.0.0.1:${game.server.address().port}/healthz`).then(r => r.json());
  assert.equal(health.ok, true);
  assert.equal(health.persistence, 'memory');
  assert.equal(health.hz, 30);
  const { host, guest, hostWelcome, guestWelcome } = await openPair(game.server);
  assert.match(hostWelcome.code, /^\d{6}$/);
  assert.equal(hostWelcome.side, 0);
  assert.equal(guestWelcome.side, 1);
  assert.notEqual(hostWelcome.token, guestWelcome.token);
  const waiting = await host.read(isState((s, r) => r.waiting));
  assert.equal(waiting.room.paused, true);
  assert.deepEqual(waiting.room.connected, [true, false]);
  host.send({ type: 'input', input: { type: 'hit', shot: 'normal' } });
  await host.read(isState(s => s.phase === 'toss' && s.time - s.phaseAt > .2));
  host.send({ type: 'input', input: { type: 'hit', shot: 'normal' } });
  const flight = await host.read(isState(s => s.phase === 'rally' && s.ball.z < 5 && s.ball.vz < 0));
  const peer = await guest.read(isState(s => s.time === flight.state.time));
  assert.deepEqual(peer.state.ball, flight.state.ball);
  assert.deepEqual(peer.state.players, flight.state.players);
  const point = await guest.read(isState(s => s.score.labels[0] === '15'));
  const samePoint = await host.read(isState(s => s.time === point.state.time));
  assert.equal(samePoint.state.reason, '二次落地');
  assert.deepEqual(point.state.score, samePoint.state.score);
  assert.ok(!JSON.stringify(point).includes(hostWelcome.token));
});

test('only the bound player moves, pause freezes play and a disconnected seat is reserved', async t => {
  const game = await startServer(local);
  t.after(() => game.close());
  const { host, guest, hostWelcome, guestWelcome } = await openPair(game.server);
  const start = (await host.read(isState((s, r) => !r.paused))).state;
  guest.send({ type: 'input', input: { type: 'move', x: 1, z: 0 } });
  const moved = (await host.read(isState(s => s.players[1].x > start.players[1].x + .24))).state;
  assert.deepEqual(moved.players[0], start.players[0]);
  guest.send({ type: 'input', input: { type: 'stop' } });
  guest.send({ type: 'pause', paused: true });
  const paused = await host.read(isState((s,r) => r.manualPause));
  guest.send({ type: 'input', input: { type: 'hit', shot: 'lob' } });
  host.send({ type: 'pause', paused: false });
  const resumed = await guest.read(isState((s,r) => !r.paused && s.time === paused.state.time));
  assert.deepEqual(paused.state.ball, resumed.state.ball);
  guest.socket.terminate();
  const lost = await host.read(isState((s,r) => r.paused && !r.waiting && !r.connected[1]));
  const replacement = await client(game.server);
  replacement.send({ type: 'join', code: guestWelcome.code });
  await replacement.read(isError('ROOM_FULL'));
  replacement.send({ type: 'resume', code: guestWelcome.code, token: '0'.repeat(32) });
  await replacement.read(isError('BAD_TOKEN'));
  replacement.send({ type: 'resume', code: guestWelcome.code, token: guestWelcome.token });
  const rejoined = await replacement.read(m => m.type === 'welcome');
  assert.equal(rejoined.side, 1);
  await replacement.read(isState((s,r) => r.loading && r.paused));
  replacement.send({ type: 'ready' });
  const snapshot = await replacement.read(isState((s,r) => !r.paused));
  assert.equal(snapshot.state.time, lost.state.time);
  assert.deepEqual(snapshot.state.ball, lost.state.ball);
  assert.deepEqual(snapshot.state.score, lost.state.score);
  assert.notEqual(hostWelcome.token, rejoined.token);
});

test('restore persists the last active point and original offline deadlines across restarts', async t => {
  let now = 1_800_000_000_000, saved = null;
  const store = {
    kind: 'test',
    async read() { return structuredClone(saved); },
    async write(value) { saved = structuredClone(value); },
  };
  const options = { ...local, now: () => now, store };
  const first = await startServer(options);
  t.after(() => first.close());
  const { host, guest, hostWelcome, guestWelcome } = await openPair(first.server);
  host.send({ type: 'input', input: { type: 'hit' } });
  await guest.read(isState(s => s.phase === 'toss' && s.ball.y > 1.9));
  guest.socket.terminate();
  const frozen = await host.read(isState((s,r) => r.paused && !r.waiting && !r.connected[1]));
  const disconnectedAt = now;
  now += 90_000;
  await first.close();
  assert.ok(saved);
  assert.ok(!JSON.stringify(saved).includes(hostWelcome.token));
  now += 80_000;
  const second = await startServer(options);
  t.after(() => second.close());
  const hostAgain = await client(second.server);
  hostAgain.send({ type: 'resume', code: hostWelcome.code, token: hostWelcome.token });
  const waiting = await hostAgain.read(isState((s,r) => r.paused && !r.waiting));
  assert.deepEqual(waiting.state.ball, frozen.state.ball);
  assert.equal(waiting.state.time, frozen.state.time);
  assert.equal(waiting.state.phase, 'toss');
  const guestAgain = await client(second.server);
  now = disconnectedAt + 300_001;
  guestAgain.send({ type: 'resume', code: guestWelcome.code, token: guestWelcome.token });
  await guestAgain.read(m => m.type === 'error' && ['ROOM_NOT_FOUND','SESSION_EXPIRED'].includes(m.code));
  await hostAgain.read(isError('ROOM_CLOSED'));
});

test('a graceful restart lets both players resume a shared game before expiration', async t => {
  let saved;
  const store = { kind:'test', async read() { return saved; }, async write(value) { saved = structuredClone(value); } };
  const first = await startServer({ ...local, store });
  t.after(() => first.close());
  const { host, hostWelcome, guestWelcome } = await openPair(first.server);
  host.send({ type: 'pause', paused: true });
  const paused = await host.read(isState((s,r) => r.manualPause));
  await first.close();
  const second = await startServer({ ...local, store });
  t.after(() => second.close());
  const a = await client(second.server), b = await client(second.server);
  for (const [p, creds] of [[a, hostWelcome], [b, guestWelcome]]) {
    p.send({ type: 'resume', code: creds.code, token: creds.token });
    await p.read(m => m.type === 'welcome' && m.side === creds.side);
    p.send({ type: 'ready' });
  }
  await a.read(isState((s,r) => r.manualPause && r.connected.every(Boolean)));
  a.send({ type: 'pause', paused: false });
  const play = await b.read(isState((s,r) => !r.paused && s.time > paused.state.time));
  assert.deepEqual(play.state.score, paused.state.score);
  b.send({ type: 'leave' });
  await a.read(isError('ROOM_CLOSED'));
  await second.close();
  assert.equal(saved.rooms.length, 0);
});

test('validates settings and input parameters and keeps both seats and scores server-owned', async t => {
  const game = await startServer(local);
  t.after(() => game.close());
  const a = await client(game.server);
  a.send({ type: 'input', input: { type: 'stop' } });
  await a.read(isError('NO_ROOM'));
  a.send({ type: 'create', settings: { ...online, games: -3 } });
  await a.read(isError('BAD_SETTINGS'));
  a.send({ type: 'create', settings: online });
  const creds = await a.read(m => m.type === 'welcome');
  a.send({ type: 'ready' });
  const b = await client(game.server);
  b.send({ type: 'join', code: creds.code });
  await b.read(m => m.type === 'welcome');
  b.send({ type: 'ready' });
  const start = await a.read(isState((s,r) => !r.paused));
  b.send({ type: 'input', input: { type: 'move', x: 4, z: 0 } });
  await b.read(isError('BAD_INPUT'));
  b.send({ type: 'score', score: { games: [0, 3] } });
  await b.read(isError('BAD_COMMAND'));
  b.send({ type: 'input', side: 0, input: { type: 'move', x: 1, z: 0 } });
  const after = await a.read(isState(s => s.players[1].x > start.state.players[1].x + .24));
  assert.deepEqual(after.state.players[0], start.state.players[0]);
  assert.deepEqual(after.state.score, start.state.score);
  assert.deepEqual(after.state.ball, start.state.ball);
});

test('an earlier slow checkpoint cannot resurrect a room that was subsequently closed', async t => {
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  let saved, count = 0;
  const store = {
    kind: 'test',
    async read() { return null; },
    async write(snapshot) {
      if (count++ === 0) await slow;
      saved = structuredClone(snapshot);
    },
  };
  const game = await startServer({ ...local, store });
  t.after(async () => { release(); await game.close(); });
  const { host, guest } = await openPair(game.server);
  guest.send({ type: 'leave' });
  await host.read(isError('ROOM_CLOSED'));
  release();
  await game.close();
  assert.ok(count >= 2);
  assert.deepEqual(saved.rooms, []);
});

test('replacing a stale open connection releases the previous movement input', async t => {
  const game = await startServer(local);
  t.after(() => game.close());
  const { host, guest, guestWelcome } = await openPair(game.server);
  const before = await host.read(isState((s,r) => !r.paused));
  guest.send({ type: 'input', input: { type: 'move', x: 1, z: 0 } });
  await host.read(isState(s => s.players[1].x > before.state.players[1].x + .24));
  const replacement = await client(game.server);
  const oldClosed = once(guest.socket, 'close');
  replacement.send({ type: 'resume', code: guestWelcome.code, token: guestWelcome.token });
  await replacement.read(isState((s,r) => r.loading && r.paused));
  replacement.send({ type: 'ready' });
  const takeover = await replacement.read(isState((s,r) => !r.paused));
  assert.equal((await oldClosed)[0], 4001);
  const later = await replacement.read(isState(s => s.time >= takeover.state.time + .09));
  assert.equal(later.state.players[1].x, takeover.state.players[1].x);
});

for (const [mode, phase] of [['quick', 'over'], ['tour', 'round']]) {
  test(`a late pause or an older paused checkpoint cannot strand the ${phase} result`, async t => {
    for (const oldPause of [false, true]) {
      const token = randomBytes(24).toString('base64url'), code = '731753';
      const hash = createHash('sha256').update(token).digest('hex');
      const match = createMatch({ mode });
      Object.assign(match, { phase, winner: 0 });
      match.score.games = [3, 0];
      const store = {
        kind: 'test',
        async read() { return { version: 1, savedAt: Date.now(), rooms: [{ code, match, seats: [{ hash }, null], manualPause: oldPause }] }; },
        async write() {},
      };
      const game = await startServer({ ...local, store });
      t.after(() => game.close());
      const player = await client(game.server);
      player.send({ type: 'resume', code, token });
      const result = await player.read(isState(s => s.phase === phase));
      assert.equal(result.room.manualPause, false);
      const mark = player.messages.length;
      player.send({ type: 'pause', paused: true });
      player.send(phase === 'over' ? { type: 'rematch' } : { type: 'input', input: { type: 'next' } });
      const continued = await player.read(isState((s,r) => r.manualPause || s.phase === 'ready'), mark);
      assert.equal(continued.state.phase, 'ready');
      assert.equal(continued.room.paused, false);
      assert.equal(continued.state.round, phase === 'round' ? 2 : 1);
      await game.close();
    }
  });
}
