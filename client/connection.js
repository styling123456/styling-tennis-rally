const key = 'styling-tennis-seat-v1';
export function savedSeat() {
  try {
    const seat = JSON.parse(sessionStorage.getItem(key));
    return /^\d{6}$/.test(seat?.code) && typeof seat.token === 'string' ? seat : null;
  } catch { return null; }
}
function save(seat) {
  try {
    if (seat) sessionStorage.setItem(key, JSON.stringify({ code: seat.code, token: seat.token }));
    else sessionStorage.removeItem(key);
  } catch { /* The current socket can still play when browser storage is disabled. */ }
}

export function connect(first, callbacks) {
  let ws, seat = first.type === 'resume' ? first : null, stopped = false;
  let retries = 0, retryTimer, firstDrop;
  function send(message) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }
  function close(leave = true) {
    stopped = true;
    clearTimeout(retryTimer);
    if (leave) { send({ type: 'leave' }); save(null); }
    if (ws && ws.readyState < WebSocket.CLOSING) ws.close();
  }
  function fail(message) {
    close(false); save(null); callbacks.error(message);
  }
  function open() {
    const url = new URL('/ws', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url); ws = socket;
    socket.onopen = () => { if (!stopped) send(seat ? { type: 'resume', code: seat.code, token: seat.token } : first); };
    socket.onmessage = ({ data }) => {
      if (stopped) return;
      const msg = JSON.parse(data);
      if (msg.type === 'welcome') {
        seat = msg; save(msg); retries = 0; firstDrop = undefined;
        callbacks.welcome(msg);
      } else if (msg.type === 'state') callbacks.state(msg.state, msg.room);
      else if (msg.type === 'error') {
        if (!seat || ['BAD_TOKEN','ROOM_NOT_FOUND','ROOM_CLOSED','SESSION_EXPIRED','BAD_CODE'].includes(msg.code)) fail(msg.message);
        else callbacks.notice(msg.message);
      }
    };
    socket.onclose = event => {
      if (stopped) return;
      if (event.code === 4001) { fail('比赛已在另一个窗口继续。'); return; }
      firstDrop ??= Date.now();
      if (!seat || Date.now() - firstDrop >= 300000) { fail(seat ? '重连时间已到，请重新开局。' : '无法连接比赛服务，请稍后重试。'); return; }
      callbacks.disconnected();
      retryTimer = setTimeout(open, Math.min(4000, 350 * 2 ** Math.min(retries++, 4)));
    };
  }
  open();
  return { send, close };
}
