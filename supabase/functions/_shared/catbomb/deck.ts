import {
  BASE_COUNTS, CAT_TYPES, CATS_EACH, EXTRA_DEFUSES_IN_DECK, HAND_SIZE, MAX_PLAYERS, MIN_PLAYERS,
} from './constants.ts';
import { CbError } from './types.ts';
import type { CardType, Rng } from './types.ts';

/** خلط فيشر–ييتس على نسخة (لا يعدّل المدخل). */
export function shuffle<T>(arr: readonly T[], rng: Rng): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** الرزمة الأساسية: 42 بطاقة بلا مقصات ولا قنابل (غير مخلوطة). */
export function baseCards(): CardType[] {
  const out: CardType[] = [];
  for (const [type, n] of Object.entries(BASE_COUNTS)) for (let i = 0; i < n; i++) out.push(type as CardType);
  for (const cat of CAT_TYPES) for (let i = 0; i < CATS_EACH; i++) out.push(cat);
  return out;
}

export interface Deal {
  hands: CardType[][];
  deck: CardType[];
}

/**
 * التوزيع (V1.3): الرزمة الأساسية تُخلط، يأخذ كل لاعب 5 بطاقات + مقصاً (يده 6)،
 * ثم يُضاف مقصّان و(عدد اللاعبين − 1) قنبلة إلى الباقي ويُخلط الكل.
 */
export function deal(n: number, rng: Rng): Deal {
  if (!Number.isInteger(n) || n < MIN_PLAYERS || n > MAX_PLAYERS) {
    throw new CbError('bad_players', `عدد اللاعبين يجب أن يكون بين ${MIN_PLAYERS} و${MAX_PLAYERS}`);
  }
  const pool = shuffle(baseCards(), rng);
  const hands: CardType[][] = [];
  for (let p = 0; p < n; p++) {
    hands.push(['defuse', ...pool.splice(0, HAND_SIZE)]);
  }
  for (let i = 0; i < EXTRA_DEFUSES_IN_DECK; i++) pool.push('defuse');
  for (let i = 0; i < n - 1; i++) pool.push('bomb');
  return { hands, deck: shuffle(pool, rng) };
}

/** عدّاد أنواع البطاقات. */
export function countTypes(cards: readonly CardType[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of cards) out[c] = (out[c] ?? 0) + 1;
  return out;
}
