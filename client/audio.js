let audio;
export function unlockAudio(enabled) {
  if (!enabled) return;
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  try { audio ??= new Audio(); if (audio.state === 'suspended') void audio.resume().catch(() => {}); } catch { /* Audio output is optional. */ }
}
export function playEvent(event, enabled) {
  if (!enabled || !audio || audio.state !== 'running') return;
  const sounds = { hit: [580, 118, .095, .19], bounce: [185, 53, .105, .12], net: [85, 42, .13, .09], toss: [205, 295, .055, .035], point: [620, 910, .16, .055] };
  const spec = sounds[event.type];
  if (!spec) return;
  const [from, to, duration, volume] = spec;
  const t = audio.currentTime, osc = audio.createOscillator(), gain = audio.createGain();
  osc.type = event.type === 'hit' ? 'triangle' : 'sine';
  osc.frequency.setValueAtTime(from * (event.shot === 'power' ? 1.32 : 1), t);
  osc.frequency.exponentialRampToValueAtTime(to, t + duration);
  gain.gain.setValueAtTime(.001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + .004);
  gain.gain.exponentialRampToValueAtTime(.001, t + duration);
  osc.connect(gain).connect(audio.destination);
  osc.onended = () => { osc.disconnect(); gain.disconnect(); };
  osc.start(t); osc.stop(t + duration + .01);
}
