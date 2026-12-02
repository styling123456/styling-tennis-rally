import { createHash, randomBytes, randomInt } from 'node:crypto';
import { WebSocket } from 'ws';
import { difficulties, modes, playerPosition, STEP, surfaces } from '../shared/court.js';
import { applyInput, createMatch, publicState, stepMatch } from './match.js';

const RECONNECT_MS = 5 * 60_000;
const codePattern = /^\d{6}$/;
const tokenPattern = /^[A-Za-z0-9_-]{32}$/;
const digest = token => createHash('sha256').update(token).digest('hex');

function settingsOf(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { mode = 'quick', games = 3, difficulty = 'beginner', surface = 'hard' } = value;
  if (!modes.includes(mode) || ![3, 6].includes(games) ||
      !difficulties.includes(difficulty) || !surfaces.includes(surface)) return null;
  return { mode, games, difficulty, surface };
}

function inputOf(value, side) {
  if (!value || typeof value !== 'object') return null;
  const { type, x, z, shot = 'normal', aim } = value;
  if (type === 'stop' || type === 'next') return { type };
  if (type === 'hit') {
    if (!['normal', 'power', 'slice', 'lob'].includes(shot)) return null;
    if (aim !== undefined && (!Number.isFinite(aim) || Math.abs(aim) > 1)) return null;
    return { type, shot, aim };
  }
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  if (type === 'move' && Math.abs(x) <= 1 && Math.abs(z) <= 1) return { type, x, z };
  if (type === 'drag') return { type, ...playerPosition(side, x, z) };
  return null;
}

function status(room) {
  const online = room.match.settings.mode === 'online';
  const connected = [Boolean(room.seats[0]?.socket), !online || Boolean(room.seats[1]?.socket)];
  const bothConnected = connected.every(Boolean);
  const loading = online && bothConnected && room.seats.some(seat => !seat.ready);
  return {
    code: room.code, connected, waiting: online && !room.seats[1], loading,
    paused: room.manualPause || !bothConnected || loading, manualPause: room.manualPause,
  };
}

const expired = (room, time) => room.seats.some(seat => seat?.until != null && seat.until <= time);
const canPause = phase => phase !== 'over' && phase !== 'round';
const send = (socket, msg) => {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
};
const error = (socket, code, message) => send(socket, { type: 'error', code, message });

function broadcast(room, roomStatus = status(room), frame = false) {
  const message = JSON.stringify({ type: 'state', state: publicState(room.match), room: roomStatus });
  for (const seat of room.seats) {
    const socket = seat?.socket;
    if (socket?.readyState === WebSocket.OPEN && (!frame || socket.bufferedAmount < 128 * 1024)) {
      socket.send(message);
    }
  }
}

function stopMotion(room) {
  applyInput(room.match, 0, { type: 'stop' });
  applyInput(room.match, 1, { type: 'stop' });
}

function restore(snapshot, rooms, time) {
  if (snapshot == null) return;
  if (snapshot.version !== 1 || !Number.isFinite(snapshot.savedAt) || !Array.isArray(snapshot.rooms)) {
    throw new Error('Unsupported checkpoint');
  }
  const restored = [];
  for (const saved of snapshot.rooms) {
    if (!codePattern.test(saved.code) || !saved.match?.settings || !Array.isArray(saved.seats) ||
        saved.seats.length !== 2 || !saved.seats[0]?.hash) throw new Error('Invalid checkpoint');
    const seats = saved.seats.map(s => s && ({
      hash: s.hash, until: s.until ?? snapshot.savedAt + RECONNECT_MS, socket: null,
    }));
    const room = { code: saved.code, seats, match: saved.match, manualPause: !!saved.manualPause && canPause(saved.match.phase) };
    if (!expired(room, time)) {
      stopMotion(room);
      restored.push(room);
    }
  }
  for (const room of restored) rooms.set(room.code, room);
}

export async function runRooms(wss, { store = null, now = Date.now } = {}) {
  const rooms = new Map(), members = new WeakMap();
  if (store) {
    try {
      restore(await store.read(), rooms, now());
    } catch {
      console.warn('比赛快照暂不可读，本次进程使用内存，保留已有快照。');
      await store.close?.();
      store = null;
    }
  }

  let halted = false, dirty = false, pending = false, writing = null, failed = false;
  function checkpoint() {
    if (!store || !dirty) return writing;
    pending = true;
    if (writing) return writing;
    writing = (async () => {
      while (pending) {
        pending = dirty = false;
        const snapshot = {
          version: 1, savedAt: now(),
          rooms: Array.from(rooms.values(), room => ({
            code: room.code, manualPause: room.manualPause, match: structuredClone(room.match),
            seats: room.seats.map(s => s && ({ hash: s.hash, until: s.until })),
          })),
        };
        try {
          await store.write(snapshot);
          failed = false;
        } catch {
          if (!failed) console.warn('比赛快照写入失败，下次保存时重试。');
          failed = dirty = true;
          break;
        }
      }
    })().finally(() => { writing = null; });
    return writing;
  }

  function changed(saveNow = false) {
    if (!store) return;
    dirty = true;
    if (saveNow) void checkpoint();
  }

  function endRoom(room, message, leaving = null) {
    rooms.delete(room.code);
    for (const seat of room.seats) {
      if (!seat?.socket) continue;
      members.delete(seat.socket);
      if (seat.socket !== leaving) error(seat.socket, 'ROOM_CLOSED', message);
      seat.socket = null;
    }
    changed(true);
  }

  function bind(socket, room, side, token) {
    const previous = room.seats[side]?.socket;
    if (previous && previous !== socket) {
      members.delete(previous);
      previous.close(4001, 'Session resumed elsewhere');
      stopMotion(room);
    }
    room.seats[side] = { hash: digest(token), until: null, socket, ready: false };
    members.set(socket, { room, side });
    send(socket, { type: 'welcome', code: room.code, side, token, settings: room.match.settings });
    broadcast(room);
    changed(true);
  }

  function lookup(socket, code) {
    if (typeof code !== 'string' || !codePattern.test(code)) {
      error(socket, 'BAD_CODE', '请输入六位数字房间码。');
      return null;
    }
    const room = rooms.get(code);
    if (!room) {
      error(socket, 'ROOM_NOT_FOUND', '房间不存在或已经结束。');
      return null;
    }
    if (expired(room, now())) {
      endRoom(room, '重连时限已过，房间已关闭。');
      error(socket, 'SESSION_EXPIRED', '重连时限已过，请重新开局。');
      return null;
    }
    return room;
  }

  function enter(socket, msg) {
    if (members.has(socket)) return error(socket, 'ALREADY_JOINED', '请先退出当前比赛。');
    if (msg.type === 'create') {
      const settings = settingsOf(msg.settings);
      if (!settings) return error(socket, 'BAD_SETTINGS', '比赛设置无效。');
      let code;
      do { code = String(randomInt(100000, 1000000)); } while (rooms.has(code));
      const room = { code, seats: [null, null], manualPause: false, match: createMatch(settings) };
      rooms.set(code, room);
      bind(socket, room, 0, randomBytes(24).toString('base64url'));
      return;
    }
    const room = lookup(socket, msg.code);
    if (!room) return;
    if (msg.type === 'join') {
      if (room.match.settings.mode !== 'online' || room.seats[1]) {
        return error(socket, 'ROOM_FULL', '这个房间没有空位。');
      }
      bind(socket, room, 1, randomBytes(24).toString('base64url'));
      return;
    }
    const hash = typeof msg.token === 'string' && tokenPattern.test(msg.token) && digest(msg.token);
    const side = room.seats.findIndex(s => s && s.hash === hash);
    if (side < 0) return error(socket, 'BAD_TOKEN', '无法恢复座位，请检查当前会话。');
    bind(socket, room, side, msg.token);
  }

  function receive(socket, msg) {
    if (halted) return;
    if (['create', 'join', 'resume'].includes(msg?.type)) return enter(socket, msg);
    const member = members.get(socket);
    if (!member) return error(socket, 'NO_ROOM', '请先进入比赛。');
    const { room, side } = member;
    switch (msg?.type) {
      case 'ready':
        if (room.match.settings.mode !== 'online' || room.seats[side].ready) return;
        room.seats[side].ready = true;
        return broadcast(room);
      case 'leave':
        endRoom(room, '对方已离开，比赛结束。', socket);
        return send(socket, { type: 'left' });
      case 'pause':
        if (typeof msg.paused !== 'boolean') return error(socket, 'BAD_INPUT', '暂停状态无效。');
        if (!canPause(room.match.phase) || msg.paused === room.manualPause) return;
        room.manualPause = msg.paused;
        if (msg.paused) stopMotion(room);
        changed(true);
        return broadcast(room);
      case 'rematch':
        if (room.match.phase !== 'over' || status(room).paused) return;
        room.match = createMatch(room.match.settings);
        changed(true);
        return broadcast(room);
      case 'input': {
        const input = inputOf(msg.input, side);
        if (!input) return error(socket, 'BAD_INPUT', '操作参数无效。');
        if (status(room).paused) return;
        applyInput(room.match, side, input);
        changed();
        return;
      }
      default:
        return error(socket, 'BAD_COMMAND', '无法识别这个操作。');
    }
  }

  wss.on('connection', socket => {
    if (halted) return socket.close(1012);
    let credit = 220, last = performance.now();
    socket.alive = true;
    socket.on('pong', () => { socket.alive = true; });
    socket.on('error', () => {}); // ws also emits close, which handles the occupied seat.
    socket.on('message', (raw, binary) => {
      const t = performance.now();
      credit = Math.min(220, credit + (t - last) * .15);
      last = t;
      if (credit < 1) return socket.close(1008, 'Too many messages');
      credit--;
      if (binary) return error(socket, 'BAD_INPUT', '请输入 JSON 文本。');
      let msg;
      try { msg = JSON.parse(raw); } catch { return error(socket, 'BAD_INPUT', '消息格式错误。'); }
      receive(socket, msg);
    });
    socket.on('close', () => {
      const member = members.get(socket);
      members.delete(socket);
      if (!member || halted) return;
      const { room, side } = member;
      const seat = room.seats[side];
      if (seat?.socket !== socket) return;
      seat.socket = null;
      seat.until = now() + RECONNECT_MS;
      stopMotion(room);
      broadcast(room);
      changed(true);
    });
  });

  const tick = setInterval(() => {
    const time = now();
    for (const room of rooms.values()) {
      if (expired(room, time)) {
        endRoom(room, '重连时限已过，房间已关闭。');
        continue;
      }
      const roomStatus = status(room);
      if (roomStatus.paused) continue;
      stepMatch(room.match, STEP);
      broadcast(room, roomStatus, true);
      changed();
    }
  }, 1000 * STEP);
  function saveActiveRooms() {
    if (store && Array.from(rooms.values()).some(room => room.seats.some(seat => seat?.socket))) changed();
    return checkpoint();
  }
  const saves = store && setInterval(saveActiveRooms, 10_000);
  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      if (!client.alive) { client.terminate(); continue; }
      client.alive = false;
      client.ping();
    }
  }, 25_000);

  return {
    get count() { return rooms.size; },
    persistence: store?.kind ?? 'memory',
    async stop() {
      halted = true;
      clearInterval(tick);
      clearInterval(heartbeat);
      clearInterval(saves);
      await writing;
      await saveActiveRooms();
      await store?.close?.();
    },
  };
}
