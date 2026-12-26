/**
 * خدمة اللعب لـ«قنبلة القط» (P2-ج): تنفيذ حركات اللاعبين وحسم المهل وإشارات الحضور بالمحرك الحقيقي.
 * الهوية تأتي من الدالة (رمز الدخول الموثّق) لا من جسم الطلب، والحركة تُتحقَّق صيغتها هنا قبل المحرك.
 * الحالة السرّية لا تغادر الخادم: يعود للعميل أحداث علنية فقط، ويقرأ صورته من الجداول بسياسات RLS.
 */
import { applyAction, setOffline, tick } from './engine.ts';
import { isBotUid, stepBots } from './bot.ts';
import { observe } from './presence.ts';
import type { ActionResult, CbAction, CbEvent, CbState, Rng } from './types.ts';
import { cleanCode, roomError } from './rooms.ts';
import type { CbRoomService } from './rooms.ts';

const ACTION_CARDS = ['attack', 'skip', 'shuffle', 'peek'] as const;
const CATS = ['cat_dalla', 'cat_ghutra', 'cat_pearl', 'cat_ship'] as const;

const bad = () => roomError('bad-request', 'حركة غير صحيحة');
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;

/** يحوّل حركة العميل إلى حركة محرك. uid دائماً من الهوية الموثّقة، وأي uid في الجسم يُهمل. */
export function parseAction(uid: string, raw: unknown): CbAction {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad();
  const a = raw as Record<string, unknown>;
  switch (a.type) {
    case 'play':
      if (!(ACTION_CARDS as readonly unknown[]).includes(a.card)) throw bad();
      return { type: 'play', uid, card: a.card as (typeof ACTION_CARDS)[number] };
    case 'pair':
      if (!(CATS as readonly unknown[]).includes(a.cat) || !isStr(a.target)) throw bad();
      return { type: 'pair', uid, cat: a.cat as (typeof CATS)[number], target: a.target };
    case 'nope':
      if (!Number.isInteger(a.chainLen) || (a.chainLen as number) < 1 || (a.chainLen as number) > 1000) throw bad();
      return { type: 'nope', uid, chainLen: a.chainLen as number };
    case 'draw':
      return { type: 'draw', uid };
    case 'reinsert':
      if (!Number.isInteger(a.position) || (a.position as number) < 1 || (a.position as number) > 1000) throw bad();
      return { type: 'reinsert', uid, position: a.position as number };
    case 'withdraw':
      return { type: 'withdraw', uid };
    default:
      throw bad();
  }
}

/** بعد أي طلب: إن كان في المباراة بوت وحان موعد حركته يلعب في المعاملة نفسها. */
function withBots(r: ActionResult | null, state: CbState, now: number, rng: Rng): ActionResult | null {
  const base = r?.state ?? state;
  if (base.phase === 'ended' || !base.players.some((p) => isBotUid(p.uid))) return r;
  const b = stepBots(base, now, rng);
  if (!b) return r;
  return r ? { state: b.state, events: [...r.events, ...b.events], private: [...r.private, ...b.private] } : b;
}

export interface PlayResult { changed: boolean; ended: boolean; events: CbEvent[] }

/** يضم نتيجتين متتاليتين (الحضور ثم الحركة). */
function then(a: ActionResult | null, state: CbState, f: (s: CbState) => ActionResult): ActionResult {
  const b = f(a?.state ?? state);
  return a ? { state: b.state, events: [...a.events, ...b.events], private: [...a.private, ...b.private] } : b;
}

export class CbPlayService {
  constructor(private rooms: CbRoomService) {}

  /** حركة لاعب. الحركة دليل حضور، ثم يحسم المحرك أي مهلة منتهية فيُرفض كل طلب يصل بعد النفاد. */
  async act(uid: string, rawCode: unknown, rawAction: unknown): Promise<PlayResult> {
    cleanCode(rawCode);
    const action = parseAction(uid, rawAction);
    return this.rooms.mutateMatch(uid, rawCode, (state, now, rng: Rng) => {
      const seen = observe(state, now, rng, uid);
      if (seen?.state.phase === 'ended') return seen;
      return withBots(then(seen, state, (s) => applyAction(s, action, now, rng)), state, now, rng);
    });
  }

  /** يحسم المهل المنتهية ويفحص الانقطاع الصامت (يستدعيه أي عضو؛ قبل أي موعد لا يُكتب شيء). */
  async tick(uid: string, rawCode: unknown): Promise<PlayResult> {
    return this.rooms.mutateMatch(uid, rawCode, (state, now, rng: Rng) => {
      const seen = observe(state, now, rng, uid);
      if (seen?.state.phase === 'ended') return seen;
      return withBots(then(seen, state, (s) => tick(s, now, rng)), state, now, rng);
    });
  }

  /** نبضة حضور (كل 6 ث): تسجّل ظهور اللاعب وتعيده «متصلاً»، وتفحص صمت الباقين. */
  async heartbeat(uid: string, rawCode: unknown): Promise<PlayResult> {
    return this.rooms.mutateMatch(uid, rawCode, (state, now, rng: Rng) => {
      const seen = observe(state, now, rng, uid);
      return seen?.state.phase === 'ended' ? seen : withBots(seen, state, now, rng);
    });
  }

  /** إبلاغ اللاعب بانقطاعه (إغلاق الصفحة): يبدأ عدّ مهلة العودة (10 ث). لا يؤثر على غيره. */
  async disconnect(uid: string, rawCode: unknown): Promise<PlayResult> {
    return this.rooms.mutateMatch(uid, rawCode, (state, now, rng: Rng) => {
      const seen = observe(state, now, rng, uid);
      if (seen?.state.phase === 'ended') return seen;
      return then(seen, state, (s) => setOffline(s, uid, now, true, rng));
    });
  }
}
