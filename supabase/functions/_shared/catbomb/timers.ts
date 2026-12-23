import { RECONNECT_GRACE_MS, TURN_FLOOR_MS, TURN_MS } from './constants.ts';
import type { CbPlayer, Clock } from './types.ts';

/** مؤقت دور جديد: 25 ثانية كاملة، والحد الأدنى لم يُستهلك. */
export function freshClock(at: number): Clock {
  return { remainingMs: TURN_MS, runningSince: at, floorUsed: false };
}

export function remainingAt(c: Clock, now: number): number {
  return c.runningSince === null ? c.remainingMs : Math.max(0, c.remainingMs - (now - c.runningSince));
}

/** تجميد عند فتح نافذة الرد: لا تُحسب مدة النافذة من مهلة صاحب الدور. */
export function freeze(c: Clock, now: number): Clock {
  return { remainingMs: remainingAt(c, now), runningSince: null, floorUsed: c.floorUsed };
}

/**
 * الاستئناف بعد النافذة: max(R, 5s) بشرط ألا يُمنح الحد الأدنى إلا مرة واحدة في الدور.
 * لا تُضاف ثوانٍ فوق ما تبقّى.
 */
export function resume(c: Clock, at: number): Clock {
  const r = c.remainingMs;
  if (!c.floorUsed && r < TURN_FLOOR_MS) return { remainingMs: TURN_FLOOR_MS, runningSince: at, floorUsed: true };
  return { remainingMs: r, runningSince: at, floorUsed: c.floorUsed };
}

/** موعد نفاد مؤقت الدور (مطلق) أو null أثناء التجميد. */
export function clockDeadline(c: Clock): number | null {
  return c.runningSince === null ? null : c.runningSince + c.remainingMs;
}

/**
 * موعد إجراء المهلة لصاحب الدور: أول الأمرين من نفاد المؤقت أو مرور 10 ثوانٍ على الانقطاع
 * (إن بدأ دوره وهو منقطع فالعدّ من بداية الدور).
 */
export function turnDue(c: Clock, active: CbPlayer): { at: number; reason: 'timer' | 'offline' } | null {
  const base = clockDeadline(c);
  if (base === null || c.runningSince === null) return null;
  if (active.offlineSince !== null) {
    const off = Math.max(active.offlineSince, c.runningSince) + RECONNECT_GRACE_MS;
    if (off < base) return { at: off, reason: 'offline' };
  }
  return { at: base, reason: 'timer' };
}
