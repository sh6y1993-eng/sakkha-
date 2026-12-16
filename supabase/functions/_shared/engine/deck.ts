import type { Card, SpecialKind } from './types.ts';

/** توزيع البطاقات الرقمية المعتمد (35). عدّل هنا فقط لتغييره. */
export const NUMBER_DISTRIBUTION: Readonly<Record<number, number>> = {
  1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 4, 7: 4, 8: 4, 9: 3,
};

export const SPECIAL_DISTRIBUTION: Readonly<Record<SpecialKind, number>> = {
  joker: 2, burn: 3, shield: 2, killer: 2,
};

export function buildDeck(
  numbers: Readonly<Record<number, number>> = NUMBER_DISTRIBUTION,
): Card[] {
  const total = Object.values(numbers).reduce((a, b) => a + b, 0);
  const valid = Object.entries(numbers).every(
    ([v, n]) => Number(v) >= 1 && Number(v) <= 9 && Number.isInteger(n) && n >= 0,
  );
  if (!valid || total !== 35) {
    throw new Error(`توزيع الأرقام يجب أن يكون 35 بطاقة من 1 إلى 9 (الحالي ${total})`);
  }
  const deck: Card[] = [];
  for (const [v, n] of Object.entries(numbers)) {
    for (let i = 1; i <= n; i++) deck.push({ id: `n${v}-${i}`, kind: 'number', value: Number(v) });
  }
  for (const [kind, n] of Object.entries(SPECIAL_DISTRIBUTION) as [SpecialKind, number][]) {
    for (let i = 1; i <= n; i++) deck.push({ id: `${kind}-${i}`, kind });
  }
  return deck;
}

/** خلط Fisher–Yates. randomInt(n) يعيد عدداً في [0, n). */
export function shuffle<T>(items: readonly T[], randomInt: (n: number) => number): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
