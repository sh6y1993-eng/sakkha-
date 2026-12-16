/** أصوات مولّدة بـ Web Audio، بلا ملفات خارجية. */
import { getSettings } from './settings';

let ctx: AudioContext | null = null;

function audio() {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}
// المتصفحات تشترط تفاعلاً من المستخدم قبل تشغيل الصوت
addEventListener('pointerdown', () => { if (getSettings().sound) audio(); }, { once: true });

function tone(freq: number, at: number, dur: number, type: OscillatorType = 'triangle', to = freq) {
  const a = audio();
  const osc = a.createOscillator();
  const gain = a.createGain();
  const t = a.currentTime + at;
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + dur);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, getSettings().volume * 0.3), t + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(a.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

const sounds = {
  draw: () => tone(520, 0, 0.09, 'triangle', 240),
  cover: () => { tone(190, 0, 0.12, 'sine', 120); tone(660, 0.05, 0.12); },
  joker: () => [523, 659, 784].forEach((f, i) => tone(f, i * 0.07, 0.16)),
  burn: () => { tone(320, 0, 0.5, 'sawtooth', 55); tone(140, 0.08, 0.4, 'square', 40); },
  killer: () => { tone(900, 0, 0.14, 'sawtooth', 200); tone(150, 0.14, 0.25, 'sine', 70); },
  shield: () => { tone(880, 0, 0.25, 'sine'); tone(1320, 0.06, 0.3, 'sine'); },
  penalty: () => { tone(220, 0, 0.18, 'square', 180); tone(165, 0.18, 0.3, 'square', 120); },
  turn: () => tone(740, 0, 0.14, 'sine'),
  win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.24)),
};

export type Sound = keyof typeof sounds;
export function play(name: Sound) {
  if (!getSettings().sound) return;
  try { sounds[name](); } catch { /* الصوت غير متاح */ }
}
