import { createMatch } from '../../functions/_shared/catbomb/engine.ts';
import type { CardType, CbState, Rng } from '../../functions/_shared/catbomb/types.ts';

/** مولّد عشوائي حتمي (mulberry32). */
export function seeded(seed: number): Rng & { float(): number } {
  let a = seed >>> 0;
  const float = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (n) => Math.floor(float() * n), float };
}

/** عشوائية مبرمجة: تعيد القيم بالترتيب (ثم 0). كل قيمة تُقصّ على [0,n). */
export function scripted(values: number[]): Rng {
  let i = 0;
  return { int: (n) => (i < values.length ? values[i++] % n : 0) };
}

export const uids = (n: number): string[] => Array.from({ length: n }, (_, i) => `u${i}`);

/**
 * حالة مضبوطة للاختبار: المقعد i = uids[i]، والدور للمقعد 0.
 * hands: أيدي مقاعد محددة؛ deck: أعلى الرزمة (بالترتيب). الباقي يؤخذ من التوزيع الحقيقي مع حفظ الأعداد.
 * المقاعد غير المحددة تأخذ مقصاً + 5 بطاقات غير قنبلة/مقص.
 */
export function mk(
  n: number,
  opts: { hands?: Record<number, CardType[]>; deck?: CardType[]; now?: number; seed?: number } = {},
): CbState {
  const { state: s } = createMatch(uids(n), seeded(opts.seed ?? 1), opts.now ?? 0);
  const byUid = new Map(s.players.map((p) => [p.uid, p]));
  s.players = uids(n).map((u, seat) => ({ ...byUid.get(u)!, seat }));
  const all: CardType[] = [...s.players.flatMap((p) => p.hand), ...s.deck];
  const take = (c: CardType): CardType => {
    const i = all.indexOf(c);
    if (i < 0) throw new Error(`mk: لا بطاقة ${c} متاحة`);
    return all.splice(i, 1)[0];
  };
  const given = opts.hands ?? {};
  for (const hand of Object.values(given)) hand.forEach(take);
  (opts.deck ?? []).forEach(take);
  for (const p of s.players) {
    if (given[p.seat]) {
      p.hand = [...given[p.seat]];
      continue;
    }
    p.hand = [take('defuse')];
    for (let k = 0; k < 5; k++) {
      const i = all.findIndex((c) => c !== 'bomb' && c !== 'defuse');
      p.hand.push(all.splice(i, 1)[0]);
    }
  }
  s.deck = [...(opts.deck ?? []), ...all];
  s.turn = { seat: 0, owed: 1 };
  return s;
}
