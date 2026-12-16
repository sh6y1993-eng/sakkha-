import { NUMBER_DISTRIBUTION } from './deck.ts';
import { opponentOf } from './engine.ts';
import type { AiTier } from './table.ts';
import type { Action, GameState } from './types.ts';

/** هوية الخصم الآلي: UUID ثابت صالح لأعمدة الجداول، ولا يطابق أي حساب حقيقي. */
export const AI_UID = '00000000-0000-4000-8000-00000000a1a1';
export const AI_NAME = 'الذكاء الاصطناعي';
export const AI_AVATAR = 4;

type Rnd = (n: number) => number;

/**
 * كم بطاقة من كل رقم ما زالت في الرزمة. تُحسب مما هو ظاهر للجميع فقط (اللوحتان والمهملات)،
 * فلا يطّلع الخصم الآلي على ترتيب الرزمة ولا على يد اللاعب.
 */
function remaining(s: GameState) {
  const seen: Record<number, number> = {};
  const count = (c: { kind: string; value?: number } | null) => { if (c?.kind === 'number') seen[c.value!] = (seen[c.value!] ?? 0) + 1; };
  for (const p of s.players) s.boards[p].forEach(count);
  s.discard.forEach(count);
  return (v: number) => (NUMBER_DISTRIBUTION[v] ?? 0) - (seen[v] ?? 0);
}

/** قرار الحماية. السهل يقرر بالنصف، والمتوسط يستخدمها دائماً، والصعب يوفّرها للمكرر الصغير. */
export function chooseShield(s: GameState, tier: AiTier, rnd: Rnd): boolean {
  const p = s.pending!;
  if (tier === 0) return rnd(2) === 0;
  if (tier === 2 && p.type === 'duplicate') return p.number >= 3;
  return true;
}

/** حركة الخصم الآلي في دوره: سحب، أو بطاقة خاصة من يده. يرى لوحة اللاعب العلنية ويده هو فقط. */
export function chooseAction(s: GameState, ai: string, tier: AiTier, rnd: Rnd): Action {
  const hand = s.hands[ai];
  const has = (k: string) => hand.some((c) => c.kind === k);
  const opp = opponentOf(s, ai);
  const mine = s.boards[ai];
  const theirs = s.boards[opp];
  const left = remaining(s);

  const empties = mine.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0);
  const jokerSlot = empties.length ? empties.reduce((a, b) => (left(b + 1) < left(a + 1) ? b : a)) : -1; // أقل رقم متبقٍ = أقل خطر مكرر
  const killerSlot = theirs.findIndex((c) => c?.kind === 'joker');
  const burnSlots = theirs.map((c, i) => (c?.kind === 'number' ? i : -1)).filter((i) => i >= 0);
  const burnSlot = burnSlots.length ? burnSlots.reduce((a, b) => (left(b + 1) < left(a + 1) ? b : a)) : -1; // يحرق الرقم الأصعب إعادة تغطيته

  const chance = (pct: number) => rnd(100) < pct;
  const options: Action[] = [];
  if (has('killer') && killerSlot >= 0) options.push({ type: 'killer', slot: killerSlot });
  if (has('burn') && burnSlot >= 0) options.push({ type: 'burn', slot: burnSlot });
  if (has('joker') && jokerSlot >= 0) options.push({ type: 'joker', slot: jokerSlot });

  if (tier === 0) {
    // سهل: يسحب غالباً، وأحياناً يرمي بطاقة خاصة بلا تخطيط
    if (options.length && chance(25)) return options[rnd(options.length)];
    return { type: 'draw' };
  }
  if (tier === 1) {
    const killer = options.find((o) => o.type === 'killer');
    const burn = options.find((o) => o.type === 'burn');
    const joker = options.find((o) => o.type === 'joker');
    if (killer && chance(70)) return killer;
    if (burn && chance(60)) return burn;
    if (joker && chance(50)) return joker;
    return { type: 'draw' };
  }
  // صعب: قاتل الجوكر والحرق متى أمكن، والجوكر فقط على خانة خطرها منخفض
  const killer = options.find((o) => o.type === 'killer');
  if (killer) return killer;
  const burn = options.find((o) => o.type === 'burn');
  if (burn) return burn;
  if (has('joker') && jokerSlot >= 0 && left(jokerSlot + 1) <= 1) return { type: 'joker', slot: jokerSlot };
  return { type: 'draw' };
}
