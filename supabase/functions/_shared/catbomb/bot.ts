/**
 * البوت (وضع اللعب ضد البوت). يعمل من الخادم بنفس القواعد: لا يرى إلا يده ولمحته الخاصة والمعلومات العلنية،
 * ويلعب بحركات المحرك نفسه (applyAction) فلا يملك أي امتياز. لا مؤقتات في الخلفية: أي استدعاء من اللاعب
 * (نبضة أو tick أو حركة) يُنفّذ ما حان من حركات البوت، وبينها «زمن تفكير» حتى لا يبدو فورياً.
 *
 * هوية البوت: معرّف UUID يبدأ بـ b0b0000L حيث L = 1 سهل، 2 متوسط، 3 صعب، وبقيته عشوائي فريد لكل غرفة
 * (لأن مؤشر الغرفة مفتاح أساسي بالمعرّف). بهذا لا نحتاج عموداً جديداً في قاعدة البيانات.
 */
import {
  BOT_HARD_FROM_XP, BOT_MEDIUM_FROM_XP, BOT_THINK_MIN_MS, BOT_THINK_SPAN_MS, NOPE_WINDOW_MS, REINSERT_MS,
} from './constants.ts';
import { applyAction, playerOf } from './engine.ts';
import { CbError } from './types.ts';
import type { ActionResult, CardType, CatType, CbAction, CbPlayer, CbState, Rng } from './types.ts';

import { LEVEL_AR } from './constants.ts';
export { LEVEL_AR };
export type { BotLevel } from './constants.ts';
import type { BotLevel } from './constants.ts';
const DIGIT: Record<BotLevel, string> = { easy: '1', medium: '2', hard: '3' };
const FROM_DIGIT: Record<string, BotLevel> = { '1': 'easy', '2': 'medium', '3': 'hard' };

export const BOT_NAMES: Record<BotLevel, string> = { easy: 'بوت سهل', medium: 'بوت متوسط', hard: 'بوت صعب' };

const BOT_RE = /^b0b0000([123])-/;
export const isBotUid = (uid: string): boolean => BOT_RE.test(uid);
export const botLevelOf = (uid: string): BotLevel | null => {
  const m = BOT_RE.exec(uid);
  return m ? FROM_DIGIT[m[1]] : null;
};

/** معرّف بوت جديد: يبدأ بوسم المستوى والباقي من rng (24 خانة سداسية). */
export function makeBotUid(level: BotLevel, rng: Rng): string {
  const hex = (n: number) => Array.from({ length: n }, () => rng.int(16).toString(16)).join('');
  return `b0b0000${DIGIT[level]}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`;
}

export function levelForXp(totalXp: number): BotLevel {
  if (totalXp >= BOT_HARD_FROM_XP) return 'hard';
  if (totalXp >= BOT_MEDIUM_FROM_XP) return 'medium';
  return 'easy';
}

// ───────────── مواعيد اللعب ─────────────

/** تأخير «تفكير» ثابت للحالة نفسها (لا يتغير بين استدعاءين، فلا يتأخر البوت أكثر كلما سُئل). */
function jitter(s: CbState, salt: number): number {
  const h = (s.turnNo * 7919 + s.discard.length * 104729 + s.deck.length * 31 + salt * 13) >>> 0;
  return BOT_THINK_MIN_MS + (h % BOT_THINK_SPAN_MS);
}

/** موعد حركة البوت في الحالة الحالية، أو null إن لم يكن عليه شيء الآن. */
export function botDueAt(s: CbState, bot: CbPlayer): number | null {
  if (s.phase === 'turn' && s.players[s.turn.seat].uid === bot.uid) {
    return s.clock.runningSince === null ? null : s.clock.runningSince + jitter(s, bot.seat);
  }
  if (s.phase === 'window' && s.window) return s.window.endsAt - NOPE_WINDOW_MS + jitter(s, bot.seat) - 300;
  if (s.phase === 'reinsert' && s.reinsert?.uid === bot.uid) return s.reinsert.endsAt - REINSERT_MS + jitter(s, bot.seat);
  return null;
}

// ───────────── القرار ─────────────

const CATS: CatType[] = ['cat_dalla', 'cat_ghutra', 'cat_pearl', 'cat_ship'];
const chance = (rng: Rng, p: number) => rng.int(1000) < p * 1000;
const count = (hand: CardType[], c: CardType) => hand.filter((x) => x === c).length;

function nextAliveAfter(s: CbState, uid: string): string | null {
  const from = playerOf(s, uid)?.seat;
  if (from === undefined) return null;
  for (let i = 1; i <= s.n; i++) {
    const q = s.players[(from + i) % s.n];
    if (q.status === 'alive') return q.uid;
  }
  return null;
}

const PARAMS = {
  medium: { riskNoDefuse: 0.2, riskDefuse: 0.34, playChance: 0.6, peekChance: 0.5, pairChance: 0.3, nopeThreat: 0.5, renope: 0 },
  hard: { riskNoDefuse: 0.12, riskDefuse: 0.2, playChance: 0.9, peekChance: 0.85, pairChance: 0.6, nopeThreat: 0.95, renope: 0.7 },
} as const;

/** ما يفعله البوت الآن، أو null إن لم يفعل شيئاً (مثلاً لا يردّ على نافذة). */
export function chooseBotAction(s: CbState, uid: string, level: BotLevel, rng: Rng): CbAction | null {
  const me = playerOf(s, uid);
  if (!me || me.status !== 'alive') return null;

  if (s.phase === 'reinsert' && s.reinsert?.uid === uid) {
    const max = s.deck.length + 1;
    let position: number;
    if (level === 'easy') position = 1 + rng.int(max);
    else if (level === 'medium') position = 1 + rng.int(Math.min(max, 3));
    else position = chance(rng, 0.6) ? 1 : chance(rng, 0.6) ? Math.min(2, max) : 1 + rng.int(max);
    return { type: 'reinsert', uid, position };
  }

  if (s.phase === 'window' && s.window) {
    if (level === 'easy') return null;
    const P = PARAMS[level];
    const w = s.window;
    const last = w.nopes.length ? w.nopes[w.nopes.length - 1] : w.base.uid;
    if (last === uid || count(me.hand, 'nope') === 0) return null;
    const resolves = w.nopes.length % 2 === 0; // ما لم يُلغَ، ستُنفَّذ البطاقة الأصلية
    const hitsMe = w.base.uid !== uid
      && ((w.base.kind === 'attack' && nextAliveAfter(s, w.base.uid) === uid) || (w.base.kind === 'pair' && w.base.target === uid));
    const mineCancelled = !resolves && w.base.uid === uid && (w.base.kind === 'attack' || w.base.kind === 'skip');
    if ((resolves && hitsMe && chance(rng, P.nopeThreat)) || (mineCancelled && chance(rng, P.renope))) {
      return { type: 'nope', uid, chainLen: 1 + w.nopes.length };
    }
    return null;
  }

  if (s.phase !== 'turn' || s.players[s.turn.seat].uid !== uid) return null;
  if (level === 'easy') return { type: 'draw', uid }; // يسحب فقط

  const P = PARAMS[level];
  const hand = me.hand;
  const has = (c: CardType) => hand.includes(c);
  const defuse = has('defuse');
  const top = me.peek?.[0];
  const alive = s.players.filter((p) => p.status === 'alive');

  // 1) أعرف أن القنبلة هي التالية: أهرب منها بما يُنهي الدور بلا سحب، وإلا أخلط، وإلا أسحب (فإن لم أملك تفكيكاً أخرج)
  if (top === 'bomb') {
    if (has('skip')) return { type: 'play', uid, card: 'skip' };
    if (has('attack')) return { type: 'play', uid, card: 'attack' };
    if (has('shuffle') && !defuse) return { type: 'play', uid, card: 'shuffle' };
    return { type: 'draw', uid };
  }

  // 2) زوج قطط: سرقة من أكثر الخصوم أوراقاً
  const pairCat = CATS.find((c) => count(hand, c) >= 2);
  if (pairCat && chance(rng, P.pairChance)) {
    const victims = alive.filter((p) => p.uid !== uid && p.hand.length > 0).sort((a, b) => b.hand.length - a.hand.length);
    if (victims.length) return { type: 'pair', uid, cat: pairCat, target: victims[0].uid };
  }

  // 3) لمحة مبكرة تكشف التالي
  if (!me.peek && has('peek') && s.deck.length > 3 && chance(rng, P.peekChance)) return { type: 'play', uid, card: 'peek' };

  // 4) نعرف أن التالي آمن: نسحب
  if (top !== undefined) return { type: 'draw', uid };

  // 5) لا نعرف: نقيس الخطر (قنابل الرزمة = الأحياء − 1) ونتفادى السحب عند ارتفاعه
  const risk = Math.min(1, Math.max(0, alive.length - 1) / Math.max(1, s.deck.length));
  const limit = defuse ? P.riskDefuse : P.riskNoDefuse;
  if (risk > limit && (has('skip') || has('attack')) && chance(rng, P.playChance)) {
    const attackFirst = level === 'hard' && has('attack');
    return { type: 'play', uid, card: attackFirst || !has('skip') ? 'attack' : 'skip' };
  }
  return { type: 'draw', uid };
}

// ───────────── التنفيذ ─────────────

const merge = (a: ActionResult | null, b: ActionResult): ActionResult =>
  a ? { state: b.state, events: [...a.events, ...b.events], private: [...a.private, ...b.private] } : b;

/**
 * ينفّذ حركات البوت المستحقّة (حتى ثلاث متتالية) فوق الحالة الحالية. يعيد null إن لم يتحرك أحد.
 * خطأ قاعدة من حركة بوت لا يُسقط الطلب: يتوقف البوت فقط، وتتولى مهلة الدور أمره كأي لاعب.
 */
export function stepBots(state: CbState, now: number, rng: Rng): ActionResult | null {
  let out: ActionResult | null = null;
  let cur = state;
  for (let i = 0; i < 3 && cur.phase !== 'ended'; i++) {
    let moved: ActionResult | null = null;
    for (const p of cur.players) {
      const level = botLevelOf(p.uid);
      if (!level || p.status !== 'alive') continue;
      const due = botDueAt(cur, p);
      if (due === null || now < due) continue;
      const action = chooseBotAction(cur, p.uid, level, rng);
      if (!action) continue;
      try {
        moved = applyAction(cur, action, now, rng);
      } catch (e) {
        if (!(e instanceof CbError)) throw e;
        continue;
      }
      break;
    }
    if (!moved) break;
    out = merge(out, moved);
    cur = moved.state;
  }
  return out;
}
