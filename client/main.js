import { icon, paintIcons } from './icons.js';
import { connect, savedSeat } from './connection.js';
import { attachControls } from './controls.js';
import { playEvent, unlockAudio } from './audio.js';

const $ = id => document.getElementById(id);
const modeNames = { quick: '快速对战', training: '击球训练', tour: '五轮巡回赛', online: '好友联机' };
const venueNames = { hard: '蓝色硬地', grass: '草地', clay: '红土', desert: '沙漠', coast: '海滨', moon: '月球' };
const levels = { beginner: '入门', club: '俱乐部', expert: '高手' };
const names = ['五条悟', '夏油杰'];
const defaultPrefs = { games: 3, difficulty: 'beginner', surface: 'hard', sound: true };
let prefs = { ...defaultPrefs };
try {
  const saved = JSON.parse(localStorage.getItem('styling-tennis-settings')) || {};
  if ([3, 6].includes(saved.games)) prefs.games = saved.games;
  if (Object.hasOwn(levels, saved.difficulty)) prefs.difficulty = saved.difficulty;
  if (Object.hasOwn(venueNames, saved.surface)) prefs.surface = saved.surface;
  if (typeof saved.sound === 'boolean') prefs.sound = saved.sound;
} catch { /* Private windows can play with defaults. */ }

let socket, arena, controls, mine, state, room, disconnected, starting, generation = 0;
let frameId, lastFrame, overlayKey, lastEvent = 0, hudKey, toastTimer, trainingEnded = false;
let acknowledgeFirstFrame = false;
paintIcons();
function preferences() {
  $('surface').value = prefs.surface;
  document.querySelectorAll('[data-setting]').forEach(group => {
    group.querySelectorAll('button').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.value === String(prefs[group.dataset.setting]))));
  });
  document.querySelectorAll('.sound-btn').forEach(btn => {
    btn.innerHTML = icon(prefs.sound ? 'volume' : 'mute', 18);
    btn.setAttribute('aria-label', prefs.sound ? '关闭音效' : '开启音效');
    btn.setAttribute('aria-pressed', String(prefs.sound));
    btn.title = btn.getAttribute('aria-label');
  });
  $('sound-switch').setAttribute('aria-checked', String(prefs.sound));
  try { localStorage.setItem('styling-tennis-settings', JSON.stringify(prefs)); } catch {}
}
function toggleSound() {
  prefs.sound = !prefs.sound; preferences(); unlockAudio(prefs.sound);
  if (prefs.sound) playEvent({ type: 'bounce' }, true);
}
preferences();
document.querySelectorAll('.sound-btn,#sound-switch').forEach(btn => btn.addEventListener('click', toggleSound));
$('surface').addEventListener('change', event => { prefs.surface = event.target.value; preferences(); });
document.querySelectorAll('[data-setting] button').forEach(btn => btn.addEventListener('click', () => {
  const key = btn.parentElement.dataset.setting;
  prefs[key] = key === 'games' ? Number(btn.dataset.value) : btn.dataset.value;
  preferences();
}));
let seenGuide;
try { seenGuide = localStorage.getItem('styling-tennis-guide'); localStorage.setItem('styling-tennis-guide','seen'); } catch {}
$('intro').hidden = Boolean(seenGuide);
$('dismiss-intro').onclick = () => { $('intro').hidden = true; };
const guideLines = [
  ['移动', '按住自己的球员拖动，松手即停。键盘可用 WASD 或方向键。'],
  ['发球', '轻按空格或「击球」抛球，待球升高后再按一次发球。'],
  ['回击', '移动到来球旁按击球，可稍早出手。击球前向左或右移动，即可瞄准空档。'],
  ['变化', 'Shift＋空格强击，Q 切削，E 吊高球。触屏可直接按同名按钮。'],
  ['得分', '界内落地两次得分。出界或回球未过网失分。40 平后需连赢两分，平局抢七也须领先两分。'],
];
function openDialog(kind, body) {
  $('dialog-icon').innerHTML = icon(kind, 23);
  $('dialog-content').innerHTML = body;
  if (!$('dialog').open) $('dialog').showModal();
}
function guide() {
  openDialog('book', '<h2>新手指南</h2>'+guideLines.map(([a,b])=>'<div class="guide-line"><b>'+a+'</b><p>'+b+'</p></div>').join('')+'<div class="dialog-actions"><button class="primary" id="got-it">知道了</button></div>');
  $('got-it').onclick = () => $('dialog').close();
}
document.querySelectorAll('[data-open-guide]').forEach(btn => btn.onclick = guide);
$('dialog-close').onclick = () => $('dialog').close();
$('dialog').addEventListener('click', e => { if (e.target === $('dialog')) { const r=e.target.getBoundingClientRect(); if (e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) e.target.close(); } });
function toast(message) {
  $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3200);
}
async function checkHealth() {
  try {
    const response = await fetch('/healthz', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!(await response.json()).ok) throw Error();
    $('health').classList.add('up'); $('health').innerHTML='<i></i>球场在线';
  } catch { $('health').classList.remove('up'); $('health').innerHTML='<i></i>服务离线'; }
}
void checkHealth();
$('join').onclick = () => {
  openDialog('link', '<h2>加入好友房间</h2><p>输入好友分享的六位数字房间码。</p><form id="join-form"><input id="room-input" aria-label="六位房间码" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" placeholder="000000" required><div class="dialog-actions"><button class="primary" type="submit">加入房间</button></div></form>');
  $('room-input').focus();
  $('join-form').onsubmit = e => {
    e.preventDefault(); const code = $('room-input').value.trim();
    if (!/^\d{6}$/.test(code)) return;
    $('dialog').close(); start({ type:'join', code });
  };
};
document.querySelectorAll('[data-mode]').forEach(btn => btn.onclick = () => {
  const {games,difficulty,surface} = prefs;
  start({ type:'create', settings:{mode:btn.dataset.mode,games,difficulty,surface} });
});

function leave() {
  generation++;
  cancelAnimationFrame(frameId);
  controls?.dispose(); controls = undefined;
  arena?.dispose(); arena = undefined;
  socket?.close(); socket = undefined;
  mine = state = room = undefined;
  starting = disconnected = trainingEnded = acknowledgeFirstFrame = false;
  overlayKey = hudKey = ''; lastEvent = 0; lastFrame = undefined;
  $('match').hidden = true; $('home').hidden = false; document.body.classList.remove('playing');
  $('overlay').hidden = true; $('phase-note').textContent = '';
  void checkHealth();
}
function action(label, handler, primary = false) {
  const button = document.createElement('button');
  button.className = primary ? 'primary' : 'quiet-btn';
  button.textContent = label; button.onclick = handler; return button;
}
function showOverlay(key, symbol, heading, body, buttons = [], code = '') {
  if (overlayKey === key) return;
  overlayKey = key;
  controls?.cancel();
  $('overlay-icon').innerHTML = icon(symbol, 24); $('overlay-title').textContent = heading;
  const p = document.createElement('p'); p.textContent = body;
  $('overlay-content').replaceChildren(p);
  if (code) {
    const el = document.createElement('b'); el.className = 'room-code'; el.textContent = code; $('overlay-content').append(el);
  }
  $('overlay-actions').replaceChildren(...buttons); $('overlay').hidden = false;
}
function clearOverlay() { overlayKey = ''; $('overlay').hidden = true; }
function backButton() { return action('返回首页',leave); }
function copyCode() {
  if (!mine) return;
  if (!navigator.clipboard) { toast('房间码 '+mine.code); return; }
  navigator.clipboard.writeText(mine.code).then(()=>toast('已复制房间码')).catch(()=>toast('房间码 '+mine.code));
}
function togglePause() {
  if (!mine || !room || disconnected || room.waiting || room.loading || !room.connected.every(Boolean) || ['over','round'].includes(state?.phase)) return;
  socket.send({type:'pause',paused:!room.manualPause});
}
$('pause').onclick = togglePause;
function isActive() {
  return Boolean(mine && arena && room && !starting && !disconnected && !room.paused && !trainingEnded && !['round','over','point'].includes(state?.phase));
}
function note() {
  if (room.paused) return '';
  if (state.phase === 'point') {
    if (mine.settings.mode === 'training' || state.pointWinner == null) return state.reason || '换分';
    return (state.pointWinner === mine.side ? '你得分' : '对手得分')+' · '+state.reason;
  }
  if (state.phase === 'ready') {
    if (mine.settings.mode === 'training') return '准备接球 · 电脑即将送球';
    return mine.side === state.server ? (state.serveAttempt===2?'二发':'你的发球局')+' · 按击球抛球' : '等待对手发球';
  }
  if (state.phase === 'toss') return mine.side === state.server ? '看准抛球高度 · 再按击球' : '准备接发球';
  if (state.phase === 'rally') return '回合 '+state.rally+' 拍';
  return '';
}
function displayHUD() {
  if (!state || !mine || !room) return;
  const {settings,score} = state;
  const phaseText = note();
  const hkey = [score.games,score.labels,score.tiebreak,state.server,state.round,phaseText,state.training?.returns,settings.mode,settings.surface,mine.side,mine.code].join('|');
  if (hudKey !== hkey) {
    hudKey = hkey;
    $('game-mode').textContent = modeNames[settings.mode];
    $('score-rows').innerHTML = [mine.side,1-mine.side].map(i=>'<div class="score-row"><span class="serving">'+(i===state.server?'●':'')+'</span><b>'+names[i]+'<em>'+(i===mine.side?'你':settings.mode==='online'?'好友':'CPU')+'</em></b><strong>'+score.games[i]+'</strong><strong class="pts">'+score.labels[i]+'</strong></div>').join('');
    $('game-venue').textContent = [modeNames[settings.mode], venueNames[settings.surface]].join(' · ');
    $('game-meta').textContent = settings.mode==='training' ? '成功回球 '+state.training.returns+' · 最佳连续 '+state.training.best :
      [score.tiebreak?'抢七':settings.games+' 局制',settings.mode==='online'?'房间 '+mine.code:levels[settings.difficulty],settings.mode==='tour'?'第 '+state.round+' / 5 轮':''].filter(Boolean).join(' · ');
    $('phase-note').textContent = phaseText; $('phase-note').hidden = !phaseText;
  }
  if (!arena || disconnected) return;
  if (room.waiting) {
    showOverlay('waiting','users','等待好友入场','将六位房间码发给好友，对方可在首页选择「加入房间」。',[action('复制房间码',copyCode,true),backButton()],mine.code);
  } else if (!room.connected.every(Boolean)) {
    showOverlay('missing','link','对手连接中断','比赛已暂停。对手可在五分钟内回到原窗口继续比赛。',[backButton()]);
  } else if (room.loading) {
    showOverlay('loading-courts','court','等待球场就绪','双方球场载入后，比赛会自动继续。',[backButton()]);
  } else if (trainingEnded) {
    showOverlay('trained','target','训练结束','成功回球 '+state.training.returns+' 次，最佳连续 '+state.training.best+' 次。',[action('再练一次',()=>{const opts={...settings};leave();start({type:'create',settings:opts});},true),backButton()]);
  } else if (state.phase === 'over' || state.phase === 'round') {
    const round=state.phase==='round';
    const heading = round ? '晋级下一轮' : state.winner === mine.side ? (settings.mode==='tour'?'巡回赛冠军':'你赢得了比赛') : '比赛结束';
    const again = round ? action('进入第 '+(state.round+1)+' 轮',()=>socket.send({type:'input',input:{type:'next'}}),true) : action('再来一场',()=>socket.send({type:'rematch'}),true);
    showOverlay(state.phase+'-'+state.round,'trophy',heading,names[state.winner]+' 获胜 · 局分 '+score.games[0]+' ∶ '+score.games[1],[again,backButton()]);
  } else if (room.manualPause) {
    const options=[action('继续比赛',togglePause,true)];
    if (settings.mode==='training') options.push(action('结束训练',()=>{trainingEnded=true;displayHUD();}));
    options.push(backButton());
    showOverlay('paused','pause','比赛暂停',settings.mode==='online'?'双方均已暂停，任一方可恢复比赛。':'准备好后，继续这一分。',options);
  } else clearOverlay();
}
function draw(now) {
  if (!arena || !socket) return;
  controls.frame(now);
  if (state) {
    arena.render(state, lastFrame ? Math.min(.1,(now-lastFrame)/1000) : 1/60, controls.preview);
    if (acknowledgeFirstFrame && !disconnected) {
      acknowledgeFirstFrame = false;
      socket.send({type:'ready'});
    }
  }
  lastFrame=now; frameId=requestAnimationFrame(draw);
}
function start(first) {
  if (starting || socket) return;
  starting=true; disconnected=false; trainingEnded=false; lastEvent=0;
  const version=++generation;
  unlockAudio(prefs.sound);
  $('home').hidden=true; $('match').hidden=false; document.body.classList.add('playing');
  $('phase-note').hidden=true; $('score-rows').replaceChildren(); $('game-venue').textContent=''; $('game-meta').textContent='';
  showOverlay('opening','court','正在进入球场',first.type==='resume'?'正在恢复比赛席位。':'正在连接中央球场。',[backButton()]);
  socket=connect(first,{
    async welcome(msg) {
      if (version!==generation) return;
      mine=msg; disconnected=false;
      state=room=undefined;
      acknowledgeFirstFrame=msg.settings.mode==='online';
      if (arena) { starting=false; return; }
      try {
        const {createArena}=await import('./arena.js');
        if (version!==generation || arena) return;
        arena=createArena($('arena'),{side:msg.side,surface:msg.settings.surface});
        controls=attachControls($('arena'),arena,msg.side,{active:isActive,send:input=>socket?.send({type:'input',input}),pause:togglePause,unlock:()=>unlockAudio(prefs.sound)});
        starting=false; frameId=requestAnimationFrame(draw); displayHUD();
      } catch (e) {
        if (version!==generation) return;
        console.error('球场初始化失败',e);
        showOverlay('webgl','court','球场未能载入','请使用支持 WebGL 2 的浏览器，并启用图形加速。',[backButton()]);
      }
    },
    state(next,status) {
      if (version!==generation) return;
      if (state && (next.time<state.time || next.event.id<lastEvent)) lastEvent=0;
      const initial=!state || disconnected;
      state=next; room=status;
      controls?.observe(next);
      for (const e of next.events || []) {
        if (!initial && e.id>lastEvent && next.time-e.at<.55) playEvent(e,prefs.sound);
        lastEvent=Math.max(lastEvent,e.id);
      }
      displayHUD();
    },
    disconnected() {
      disconnected=true;
      showOverlay('reconnect','link','正在重连','比赛已暂停，正在使用本窗口的席位恢复连接。',[backButton()]);
    },
    error(message) {
      if (version!==generation) return;
      leave(); openDialog('link','<h2>未能继续比赛</h2><p id="error-text"></p>'); $('error-text').textContent=message;
    },
    notice:toast,
  });
}
const previous=savedSeat(); if(previous) start({type:'resume',...previous});
