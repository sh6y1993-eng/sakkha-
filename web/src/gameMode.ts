/**
 * أيّ لعبة تظهر الآن داخل التطبيق: صكّها (الافتراضي) أو «لي فجّرها».
 * مخزن صغير مستقل كي لا نمسّ شاشات صكّها: زر النمط يستدعي openCatBomb()، وRoot يبدّل الشاشة.
 * يُحفظ الاختيار في sessionStorage فيبقى عند إعادة تحميل الصفحة، ولا يلزم لاعباً جديداً فتح تبويب آخر.
 */
import { useSyncExternalStore } from 'react';

export type Game = 'sakkha' | 'catbomb';
const KEY = 'sakkha.game';

function initial(): Game {
  try {
    // رابط دعوة لي فجّرها يحمل ?cb=رمز
    if (new URLSearchParams(location.search).has('cb')) return 'catbomb';
    return sessionStorage.getItem(KEY) === 'catbomb' ? 'catbomb' : 'sakkha';
  } catch { return 'sakkha'; }
}

let current: Game = initial();
const listeners = new Set<() => void>();

function set(g: Game) {
  current = g;
  try { if (g === 'catbomb') sessionStorage.setItem(KEY, g); else sessionStorage.removeItem(KEY); } catch { /* غير متاح */ }
  listeners.forEach((l) => l());
}

export const openCatBomb = () => set('catbomb');
export function backToSakkha() {
  history.replaceState(null, '', location.pathname); // نمسح ?cb حتى لا نعود لها بالخطأ
  set('sakkha');
}
export const useGame = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => current);
