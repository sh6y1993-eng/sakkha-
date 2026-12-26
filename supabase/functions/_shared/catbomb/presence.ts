/**
 * الحضور (P2-ج): اكتشاف الانقطاع الصامت من آخر ظهور لكل لاعب (state.seen).
 * لا مؤقتات في الخلفية: أي استدعاء من لاعب متصل (نبضة، حركة، tick) يفحص الباقين.
 * القواعد: من فاتته نبضتان (12 ث) يصير منقطعاً، ومهلة العودة 10 ث والتعليق عند انقطاع الجميع يتولاهما المحرك.
 */
import { HEARTBEAT_MS, SILENT_AFTER_MS, VOID_ALL_OFFLINE_MS } from './constants.ts';
import { isBotUid } from './bot.ts';
import { playerOf, setOffline, tick } from './engine.ts';
import type { ActionResult, CbState, Rng } from './types.ts';

const chain = (a: ActionResult, f: (s: CbState) => ActionResult): ActionResult => {
  const b = f(a.state);
  return { state: b.state, events: [...a.events, ...b.events], private: [...a.private, ...b.private] };
};

/**
 * يسجّل حضور `who` (إن وُجد) ويفحص الباقين. يعيد null إن لم يتغير شيء يستحق الكتابة
 * (نبضة جديدة جداً دون أي تغيير في حالة الحضور).
 */
export function observe(state: CbState, now: number, rng: Rng, who: string | null): ActionResult | null {
  if (state.phase === 'ended') return null;
  const alive = state.players.filter((p) => p.status === 'alive');
  const seen: Record<string, number> = { ...(state.seen ?? {}) };
  for (const p of alive) seen[p.uid] ??= now;
  for (const p of alive) if (isBotUid(p.uid)) seen[p.uid] = now; // البوت حاضر دائماً: لا ينقطع ولا يُعدّ غائباً
  const prior = who ? seen[who] : undefined;

  // انقطع الجميع مدة تكفي للإلغاء (12 ث + 60 ث) ولم يستدعِ أحد الخدمة: يُحسب الإلغاء كأنه جرى في وقته
  const lastAny = Math.max(...alive.map((p) => seen[p.uid]));
  const allGone = alive.length > 0 && now - lastAny > SILENT_AFTER_MS + VOID_ALL_OFFLINE_MS;
  let r: ActionResult = { state: { ...state, seen }, events: [], private: [] };
  if (allGone) {
    const at = lastAny + SILENT_AFTER_MS;
    for (const p of alive) r = chain(r, (s) => setOffline(s, p.uid, at, true, rng));
    r = chain(r, (s) => tick(s, now, rng));
    if (r.state.phase === 'ended') return r;
  }

  if (who) seen[who] = now;
  r = { ...r, state: { ...r.state, seen } };
  const me = who ? playerOf(r.state, who) : undefined;
  if (me && me.status === 'alive' && me.offlineSince !== null) r = chain(r, (s) => setOffline(s, who!, now, false, rng));
  for (const p of alive) {
    if (p.uid === who) continue;
    const cur = playerOf(r.state, p.uid)!;
    if (cur.status === 'alive' && cur.offlineSince === null && now - seen[p.uid] > SILENT_AFTER_MS) {
      r = chain(r, (s) => setOffline(s, p.uid, now, true, rng));
    }
  }
  // نبضة حديثة جداً بلا أي تبدّل: لا نكتب (يخفف الحمل)
  const quiet = r.events.length === 0 && prior !== undefined && now - prior < HEARTBEAT_MS / 3
    && JSON.stringify({ ...r.state, seen: undefined }) === JSON.stringify({ ...state, seen: undefined });
  return quiet ? null : r;
}
