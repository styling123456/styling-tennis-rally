import { COURT, STEP, clamp, playerPosition, sideSign, modes, difficulties, surfaces } from '../shared/court.js';
import { createScore, scorePoint } from './scoring.js';

const GRAVITY = 13;
const RADIUS = .055;
const SHOTS = {
  normal: { speed: 14.7, clearance: .54, depth: 8.65, rebound: .76, friction: .75 },
  power:  { speed: 22.4, clearance: .13, depth: 10.25, rebound: .70, friction: .85 },
  slice:  { speed: 13.6, clearance: .23, depth: 6.75, rebound: .54, friction: .80 },
  lob:    { speed: 9.2,  clearance: 3.45, depth: 10.6, rebound: .81, friction: .67 },
};
const AI = [
  { speed: 2.75, reaction: .57, error: 1.00, aim: .47 },
  { speed: 4.50, reaction: .33, error: .60, aim: .70 },
  { speed: 6.40, reaction: .15, error: .25, aim: .92 },
];
const cleanControl = () => ({ x: 0, z: 0, target: null, pending: null });
const stillBall = (x, y, z) => ({ x, y, z, vx: 0, vy: 0, vz: 0 });
const swing = action => ['serve', 'forehand', 'backhand'].includes(action);

export function createMatch(options = {}, seed = Math.floor(Math.random() * 0x100000000)) {
  const settings = {
    mode: modes.includes(options?.mode) ? options.mode : 'quick',
    surface: surfaces.includes(options?.surface) ? options.surface : 'hard',
    games: options?.games === 6 ? 6 : 3,
    difficulty: difficulties.includes(options?.difficulty) ? options.difficulty : 'beginner',
  };
  const state = {
    settings, time: 0, phase: 'ready', phaseAt: 0, round: 1, rally: 0, winner: null,
    server: settings.mode === 'training' ? 1 : 0, lastHit: null, pointWinner: null, reason: '',
    players: [{}, {}], controls: [cleanControl(), cleanControl()], score: createScore(),
    event: { id: 0, type: 'ready' }, events: [], serveAttempt: 1,
    training: { streak: 0, best: 0, returns: 0, feeds: 0 },
    random: seed >>> 0, aiPlan: null, aiAt: 0, holdUntil: 0,
  };
  ready(state);
  return state;
}

function random(s) {
  s.random = (Math.imul(s.random, 1664525) + 1013904223) >>> 0;
  return s.random / 0x100000000;
}

function enter(s, phase, reason = '') {
  s.phase = phase;
  s.phaseAt = s.time;
  s.reason = reason;
}

function emit(s, type, extra = {}) {
  s.event = { id: s.event.id + 1, type, at: s.time, x: s.ball.x, y: s.ball.y, z: s.ball.z, ...extra };
  s.events.push(s.event);
  if (s.events.length > 8) s.events.shift();
}

function pose(s, side, action, force = false) {
  const p = s.players[side];
  if (p.action !== action || force) {
    p.action = action;
    p.actionAt = s.time;
  }
}

function tossPosition(s) {
  const p = s.players[s.server];
  const sign = sideSign(s.server);
  return stillBall(p.x + sign * .35, 1.32, p.z - sign * .37);
}

function ready(s) {
  const sign = sideSign(s.server);
  const parity = (s.score.points[0] + s.score.points[1]) % 2 ? -1 : 1;
  s.boxSign = -sign * parity;
  s.players.forEach((p, side) => {
    const serving = side === s.server;
    p.x = (serving ? -1 : 1) * s.boxSign * (serving ? 1.55 : 1.25);
    p.z = sideSign(side) * (serving ? COURT.halfLength + .17 : 10.35);
    p.action = 'ready';
    p.actionAt = s.time;
    s.controls[side] = cleanControl();
  });
  s.lastHit = null;
  s.pointWinner = null;
  s.rally = 0;
  s.bounces = 0;
  s.service = false;
  s.touchedNet = false;
  s.crossedNet = false;
  s.shot = 'normal';
  s.holdUntil = 0;
  s.aiPlan = null;
  s.ball = tossPosition(s);
  enter(s, 'ready');
  s.aiAt = s.time + .92;
}

function toss(s) {
  s.ball = tossPosition(s);
  s.ball.vy = 5.65;
  enter(s, 'toss');
  pose(s, s.server, 'serve', true);
  emit(s, 'toss', { side: s.server });
}

function strokeAim(s, side, aim) {
  if (Number.isFinite(aim)) return clamp(aim, -1, 1);
  const { x, target } = s.controls[side];
  const p = s.players[side];
  if (Math.abs(x) > .12) return x;
  if (target && Math.abs(target.x - p.x) > .3) return Math.sign(target.x - p.x) * .84;
  return clamp(-p.x / COURT.halfWidth * .64 + (s.ball.x - p.x) * .37, -.92, .92);
}

function aiLevel(s) {
  const base = difficulties.indexOf(s.settings.difficulty);
  const level = Math.min(2, base + (s.settings.mode === 'tour' ? (s.round - 1) * .44 : 0));
  const low = AI[Math.floor(level)], high = AI[Math.ceil(level)];
  const f = level % 1;
  return {
    speed: low.speed + (high.speed - low.speed) * f,
    reaction: low.reaction + (high.reaction - low.reaction) * f,
    error: low.error + (high.error - low.error) * f,
    aim: low.aim + (high.aim - low.aim) * f,
  };
}

function launch(s, side, shot, aim, { serving = false, feed = false } = {}) {
  const b = s.ball, p = s.players[side], sign = sideSign(side), spec = SHOTS[shot];
  let targetX = strokeAim(s, side, aim) * 3.86;
  let targetZ = -sign * spec.depth;
  let speed = spec.speed;
  let clearance = spec.clearance;
  if (serving) {
    targetX = s.boxSign * 2.0 + strokeAim(s, side, aim) * 1.65;
    targetZ = -sign * 5.65;
    speed = shot === 'power' ? 22 : 17.0;
    clearance = .18;
    if (shot === 'power' && b.vy < -2 && b.y < 2.05) {
      if (Math.abs(aim ?? 0) > .65) targetZ = -sign * (COURT.serviceLine + .55);
      else clearance = -.68;
    }
  } else if (feed) {
    targetX = [-1.6, 1.7, -.5, 2.3, -2.45, .2][s.training.feeds % 6];
    targetZ = 6.9;
    speed = 12.5;
    clearance = 1.12;
  } else {
    const wide = Math.max(0, Math.abs(b.x - p.x) - .92);
    if (shot === 'power' && (b.y < .43 || wide > .08)) {
      clearance -= .54;
      targetZ -= sign * (2.45 + wide);
      targetX += Math.sign(targetX) * wide;
    }
    if (side === 1 && s.settings.mode !== 'online') {
      const pressure = Math.min(1, Math.abs(b.x) / COURT.halfWidth + (s.shot === 'power' ? .3 : 0));
      if (random(s) < (.024 + aiLevel(s).error * .16) * pressure) {
        targetZ = -sign * (COURT.halfLength + .2 + random(s) * .85);
      }
    }
  }
  const dx = targetX - b.x, dz = targetZ - b.z;
  const fraction = clamp(-b.z / dz, .025, .975);
  const linearY = b.y + fraction * (RADIUS - b.y);
  // The required airtime follows from the height of the parabolic arc at the net.
  const netTime = Math.sqrt(Math.max(0, 2 * (COURT.netHeight + RADIUS + clearance - linearY)
    / (GRAVITY * fraction * (1 - fraction))));
  const flight = Math.max(.30, Math.hypot(dx, dz) / speed, netTime);
  b.vx = dx / flight;
  b.vz = dz / flight;
  b.vy = (RADIUS - b.y) / flight + GRAVITY * flight / 2;
  s.lastHit = side;
  s.bounces = 0;
  s.service = serving;
  s.touchedNet = false;
  s.crossedNet = false;
  s.shot = shot;
  s.rally++;
  s.holdUntil = s.time + .085;
  s.controls[side].pending = null;
  const action = serving ? 'serve' : (b.x - p.x) * sign >= -.12 ? 'forehand' : 'backhand';
  pose(s, side, action, true);
  enter(s, 'rally');
  emit(s, 'hit', { side, shot, action });
  s.aiPlan = null;
  if (side === 0 && s.settings.mode !== 'online') {
    const level = aiLevel(s);
    s.aiAt = s.time + level.reaction * (.87 + .38 * random(s));
  }
}

function canReturn(s, side) {
  if (s.phase !== 'rally' || s.lastHit === side || (s.service && !s.bounces)) return false;
  const b = s.ball, p = s.players[side], sign = sideSign(side);
  if (b.z * sign < .20 || b.y < .16 || b.y > 2.25) return false;
  const forward = (p.z - b.z) * sign;
  if (forward < -.47) return false;
  return ((b.x - p.x) / 1.24) ** 2 + ((forward - .20) / 1.03) ** 2 <= 1;
}

function attempt(s, side, shot, aim) {
  if (s.phase === 'ready' && side === s.server) {
    toss(s);
  } else if (s.phase === 'toss' && side === s.server) {
    const p = s.players[side], b = s.ball;
    if (s.time - s.phaseAt >= .115 && b.y >= 1.78 && Math.hypot(b.x - p.x, b.z - p.z) <= 1.20) {
      launch(s, side, shot, aim, { serving: true });
    }
  } else if (s.phase === 'rally' && side !== s.lastHit) {
    if (canReturn(s, side)) launch(s, side, shot, aim);
    else {
      s.controls[side].pending = { shot, aim: aim ?? null, until: s.time + .265 };
      pose(s, side, 'ready');
    }
  }
}

export function applyInput(s, side, input) {
  if ((side !== 0 && side !== 1) || !input || typeof input !== 'object') return;
  if (side === 1 && s.settings.mode !== 'online') return;
  if (input.type === 'next' && s.phase === 'round' && side === 0) {
    s.round++;
    s.winner = null;
    s.server = 0;
    s.serveAttempt = 1;
    s.score = createScore();
    ready(s);
    emit(s, 'round', { side });
    return;
  }
  if (!['ready', 'toss', 'rally'].includes(s.phase)) return;
  const c = s.controls[side];
  if (input.type === 'stop') {
    c.x = c.z = 0;
    c.target = null;
    c.dragUntil = 0;
    if (s.players[side].action === 'run') pose(s, side, 'idle');
  } else if (input.type === 'move' || input.type === 'drag') {
    if (!Number.isFinite(input.x) || !Number.isFinite(input.z)) return;
    if (input.type === 'drag') {
      const next = playerPosition(side, input.x, input.z);
      const p = s.players[side];
      if (Math.hypot(next.x - p.x, next.z - p.z) > .001) c.dragUntil = s.time + .10;
      Object.assign(p, next);
      c.target = null;
      c.x = c.z = 0;
    } else {
      c.dragUntil = 0;
      const x = clamp(input.x, -1, 1), z = clamp(input.z, -1, 1);
      const length = Math.max(1, Math.hypot(x, z));
      c.x = x / length;
      c.z = z / length;
      c.target = null;
    }
  } else if (input.type === 'hit') {
    const shot = input.shot ?? 'normal';
    if (typeof shot !== 'string' || !Object.hasOwn(SHOTS, shot) || (input.aim != null && !Number.isFinite(input.aim))) return;
    attempt(s, side, shot, input.aim);
  }
}

function move(s, side, dt, speed) {
  const p = s.players[side], c = s.controls[side];
  let dx = c.x * speed * dt, dz = c.z * speed * dt;
  if (c.target) {
    dx = c.target.x - p.x;
    dz = c.target.z - p.z;
    const fraction = Math.min(1, speed * dt / (Math.hypot(dx, dz) || 1));
    dx *= fraction;
    dz *= fraction;
  }
  const next = playerPosition(side, p.x + dx, p.z + dz);
  const running = c.dragUntil > s.time || Math.hypot(next.x - p.x, next.z - p.z) > .001;
  p.x = next.x;
  p.z = next.z;
  if (s.phase === 'toss' && side === s.server) return;
  if (swing(p.action) && s.time - p.actionAt < .45) return;
  pose(s, side, running ? 'run' : c.pending || s.phase === 'ready' ? 'ready' : 'idle');
}

function practiceResult(s, valid) {
  s.training.streak = valid ? s.training.streak + 1 : 0;
  if (valid) s.training.returns++;
  s.training.best = Math.max(s.training.best, s.training.streak);
  s.pointWinner = valid ? 0 : 1;
  enter(s, 'point', valid ? '回球落在界内' : '准备接下一球');
  emit(s, 'point', { side: s.pointWinner });
}

function point(s, side, reason) {
  if (s.settings.mode === 'training') return practiceResult(s, false);
  const result = scorePoint(s.score, side, s.server, s.settings.games);
  s.server = result.server;
  s.pointWinner = side;
  s.winner = result.winner;
  s.serveAttempt = 1;
  if (s.winner === 0 && s.settings.mode === 'tour' && s.round < 5) enter(s, 'round', reason);
  else enter(s, s.winner === null ? 'point' : 'over', reason);
  emit(s, 'point', { side, reason });
}

function repeatServe(s, letBall, cause) {
  if (!letBall && s.serveAttempt === 2) return point(s, 1 - s.server, '双误');
  if (!letBall) s.serveAttempt = 2;
  s.pointWinner = null;
  enter(s, 'point', letBall ? '发球擦网 · 重发' : cause + ' · 二发');
  emit(s, letBall ? 'let' : 'fault', { side: s.server });
}

function landing(s) {
  const b = s.ball, receiver = 1 - s.lastHit;
  const inside = Math.abs(b.x) <= COURT.halfWidth + RADIUS && b.z * sideSign(receiver) >= -RADIUS;
  s.bounces++;
  emit(s, 'bounce', { side: b.z < 0 ? 1 : 0 });
  if (s.bounces === 2) return point(s, s.lastHit, '二次落地');
  if (s.service) {
    if (!inside || Math.abs(b.z) > COURT.serviceLine + RADIUS || b.x * s.boxSign < -RADIUS) {
      return repeatServe(s, false, '发球出界');
    }
    if (s.touchedNet) return repeatServe(s, true, '');
  }
  if (!inside || Math.abs(b.z) > COURT.halfLength + RADIUS) return point(s, receiver, '回球出界');
  if (s.settings.mode === 'training' && s.lastHit === 0) return practiceResult(s, true);
  const spec = SHOTS[s.shot];
  b.vy = -b.vy * spec.rebound;
  b.vx *= spec.friction;
  b.vz *= spec.friction;
}

function groundTime(b) {
  const speed = Math.sqrt(Math.max(0, b.vy * b.vy + 2 * GRAVITY * (b.y - RADIUS)));
  return Math.max(0, (b.vy + speed) / GRAVITY);
}

function integrate(b, t) {
  b.x += b.vx * t;
  b.z += b.vz * t;
  b.y += b.vy * t - .5 * GRAVITY * t * t;
  b.vy -= GRAVITY * t;
}

function advanceBall(s, dt) {
  const b = s.ball;
  let remaining = dt;
  while (remaining > 1e-7 && s.phase === 'rally') {
    const ground = groundTime(b);
    const net = s.crossedNet || !b.vz ? Infinity : -b.z / b.vz;
    const travel = Math.max(0, Math.min(remaining, ground, net > 1e-7 ? net : Infinity));
    integrate(b, travel);
    remaining -= travel;
    if (travel === net) {
      s.crossedNet = true;
      const height = COURT.netHeight + .12 * Math.min(1, (Math.abs(b.x) / COURT.doubles) ** 2);
      if (Math.abs(b.x) <= COURT.doubles + .32 && b.y - RADIUS <= height) {
        emit(s, 'net', { side: s.lastHit });
        if (b.y < height - .06) {
          if (s.service) repeatServe(s, false, '发球触网');
          else point(s, 1 - s.lastHit, '回球触网');
        } else {
          s.touchedNet = true;
          b.vx *= .83;
          b.vz *= .83;
          b.vy *= .90;
        }
      }
    } else if (travel === ground) {
      b.y = RADIUS;
      landing(s);
    }
  }
}

function planReturn(s, level) {
  // Sample the incoming trajectory once per decision. A player can arrive late or misread the bounce.
  const predicted = { ...s.ball }, p = s.players[1], spec = SHOTS[s.shot];
  let bounced = s.bounces, best = null, bestCost = Infinity;
  for (let t = .06; t <= 3.1; t += .06) {
    const ground = groundTime(predicted);
    if (ground <= .06) {
      if (++bounced >= 2) break;
      integrate(predicted, ground);
      predicted.y = RADIUS;
      predicted.vy *= -spec.rebound;
      predicted.vx *= spec.friction;
      predicted.vz *= spec.friction;
      integrate(predicted, .06 - ground);
    } else integrate(predicted, .06);
    if (predicted.z > -.5 || predicted.z < -COURT.playerFar - .35 || predicted.y < .36 || predicted.y > 1.75) continue;
    if (s.service && !bounced) continue;
    const target = playerPosition(1, predicted.x + (p.x < predicted.x ? -.45 : .45), predicted.z - .28);
    const distance = Math.hypot(target.x - p.x, target.z - p.z);
    const cost = Math.max(0, distance - t * level.speed) * 3 + distance * .21 + t * .32;
    if (cost < bestCost) {
      best = target;
      bestCost = cost;
    }
  }
  if (!best) best = playerPosition(1, predicted.x, -COURT.halfLength);
  return playerPosition(1, best.x + (2 * random(s) - 1) * level.error, best.z + (random(s) - .5) * level.error);
}

function computer(s) {
  if (s.settings.mode === 'online') return;
  if (s.settings.mode === 'training') {
    if (s.phase === 'ready' && s.time >= s.aiAt) {
      s.ball = tossPosition(s);
      launch(s, 1, 'normal', 0, { feed: true });
      s.training.feeds++;
    }
    return;
  }
  if (s.phase === 'ready' && s.server === 1 && s.time >= s.aiAt) return toss(s);
  if (s.phase === 'toss' && s.server === 1 && s.time - s.phaseAt > .38) {
    return attempt(s, 1, 'normal', (random(s) - .5) * 1.55);
  }
  if (s.phase !== 'rally') return;
  if (s.lastHit === 1) {
    s.controls[1].target = { x: clamp(s.players[0].x * .12, -.8, .8), z: -9.0 };
    return;
  }
  if (s.time < s.aiAt) return;
  const level = aiLevel(s);
  s.aiPlan ??= planReturn(s, level);
  s.controls[1].target = s.aiPlan;
  if (canReturn(s, 1)) {
    const aim = (s.players[0].x > 0 ? -1 : 1) * level.aim + (random(s) - .5) * .45;
    const shot = random(s) < level.aim * .3 ? 'power' : 'normal';
    launch(s, 1, shot, aim);
  }
}

function tick(s, dt) {
  s.time += dt;
  if (s.phase === 'over' || s.phase === 'round') return;
  if (s.phase === 'point') {
    if (s.time - s.phaseAt >= 1.35) ready(s);
    return;
  }
  computer(s);
  for (const side of [0, 1]) {
    const isCpu = side === 1 && s.settings.mode !== 'online';
    const speed = isCpu ? aiLevel(s).speed : 6.8;
    move(s, side, dt, speed);
  }
  if (s.phase === 'ready') s.ball = tossPosition(s);
  if (s.phase === 'toss') {
    integrate(s.ball, dt);
    if (s.ball.y < 1.05) ready(s);
  } else if (s.phase === 'rally') {
    const travel = Math.min(dt, Math.max(0, s.time - s.holdUntil));
    if (travel > 0) advanceBall(s, travel);
    if (s.phase !== 'rally') return;
    const receiver = 1 - s.lastHit;
    const c = s.controls[receiver];
    if (c.pending) {
      if (s.time > c.pending.until) c.pending = null;
      else if (canReturn(s, receiver)) launch(s, receiver, c.pending.shot, c.pending.aim);
    }
  }
}

export function stepMatch(s, dt = STEP) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  for (let left = dt; left > 1e-7; left -= STEP) tick(s, Math.min(left, STEP));
}

export function publicState(s) {
  const { time, phase, phaseAt, settings, players, ball, score, server, lastHit, winner, round,
    reason, event, events, rally, serveAttempt, pointWinner, training, holdUntil, bounces } = s;
  return { time, phase, phaseAt, settings, players, ball, score, server, lastHit, winner, round,
    reason, event, events, rally, serveAttempt, pointWinner, training, holdUntil, bounces };
}
