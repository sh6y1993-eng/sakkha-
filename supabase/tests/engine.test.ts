import { describe, expect, it } from 'vitest';
import { buildDeck, shuffle } from '../functions/_shared/engine/deck.ts';
import { abandon, applyAction, coveredCount, createGame, GameError } from '../functions/_shared/engine/engine.ts';
import { publicView } from '../functions/_shared/engine/view.ts';
import type { Action, Card, GameState, Slot, SpecialCard, SpecialKind } from '../functions/_shared/engine/types.ts';

const n = (value: number, i = 1): Extract<Card, { kind: 'number' }> => ({ id: `n${value}-${i}`, kind: 'number', value });
const sp = (kind: SpecialKind, i = 1): SpecialCard => ({ id: `${kind}-${i}`, kind });

/** حالة مضبوطة: top هو ترتيب السحب (الأول يُسحب أولاً). */
function game(top: Card[] = [], padding = 5): GameState {
  const filler = Array.from({ length: padding }, (_, i) => sp('burn', 100 + i));
  const { state } = createGame(['a', 'b'], [...filler, ...top.slice().reverse()], 'a');
  return state;
}
const cover = (s: GameState, p: string, ...values: number[]) =>
  values.forEach((v) => (s.boards[p][v - 1] = n(v, 9)));
const play = (s: GameState, p: string, a: Action) => applyAction(s, p, a).state;
const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return (e as GameError).code; }
  return 'no-error';
};

describe('الرزمة', () => {
  const deck = buildDeck();
  it('44 بطاقة بمعرّفات فريدة: 35 رقمية و9 خاصة', () => {
    expect(deck).toHaveLength(44);
    expect(new Set(deck.map((c) => c.id)).size).toBe(44);
    expect(deck.filter((c) => c.kind === 'number')).toHaveLength(35);
    const count = (k: string) => deck.filter((c) => c.kind === k).length;
    expect([count('joker'), count('burn'), count('shield'), count('killer')]).toEqual([2, 3, 2, 2]);
  });
  it('التوزيع المعتمد: أربع نسخ من 1–8 وثلاث من 9', () => {
    for (let v = 1; v <= 9; v++) {
      expect(deck.filter((c) => c.kind === 'number' && c.value === v)).toHaveLength(v === 9 ? 3 : 4);
    }
  });
  it('يرفض توزيعاً لا يساوي 35', () => expect(() => buildDeck({ 1: 3 })).toThrow());
  it('الخلط لا يضيع ولا يكرر', () => {
    const s = shuffle(deck, (m) => Math.floor(Math.random() * m));
    expect(s.map((c) => c.id).sort()).toEqual(deck.map((c) => c.id).sort());
  });
});

describe('السحب والرقم المكرر', () => {
  it('يغطي الخانة الفارغة وينقل الدور', () => {
    const s = play(game([n(5)]), 'a', { type: 'draw' });
    expect(s.boards.a[4]).toEqual(n(5));
    expect(s.turn).toBe('b');
  });
  it('المكرر: خسارة بقيمة الرقم وإزالة البطاقة وتفريغ الخانة', () => {
    const g = game([n(5)]);
    cover(g, 'a', 5);
    const s = play(g, 'a', { type: 'draw' });
    expect(s.stats.a.losses).toBe(5);
    expect(s.stats.a.duplicates).toBe(1);
    expect(s.boards.a[4]).toBeNull();
    expect(s.discard.map((c) => c.id).sort()).toEqual(['n5-1', 'n5-9']);
  });
  it('الرقم فوق الجوكر يعد مكرراً ويزيل الجوكر', () => {
    const g = game([n(3)]);
    g.boards.a[2] = sp('joker') as Slot;
    const s = play(g, 'a', { type: 'draw' });
    expect(s.boards.a[2]).toBeNull();
    expect(s.stats.a.losses).toBe(3);
  });
  it('الخسائر تتراكم', () => {
    const g = game([n(9), n(1), n(7)]);
    cover(g, 'a', 9, 7); cover(g, 'b', 1);
    let s = play(g, 'a', { type: 'draw' });
    s = play(s, 'b', { type: 'draw' });
    s = play(s, 'a', { type: 'draw' });
    expect([s.stats.a.losses, s.stats.b.losses]).toEqual([16, 1]);
  });
  it('البطاقة الخاصة تذهب لليد ولا تنكشف في الأحداث أو العرض العلني', () => {
    const { state, events } = applyAction(game([sp('shield')]), 'a', { type: 'draw' });
    expect(state.hands.a).toEqual([sp('shield')]);
    expect(state.turn).toBe('b');
    expect(events).toEqual([{ type: 'draw-special', by: 'a' }]);
    const view = JSON.stringify(publicView(state, {}, 'X'));
    expect(view).not.toContain('shield-1');
    expect(view).not.toContain('"deck"');
  });
});

describe('الجوكر', () => {
  it('يغطي أي خانة فارغة بدل السحب دون خسارة', () => {
    const g = game(); g.hands.a = [sp('joker')];
    const s = play(g, 'a', { type: 'joker', slot: 7 });
    expect(s.boards.a[7]?.kind).toBe('joker');
    expect(s.deck).toHaveLength(g.deck.length);
    expect([s.turn, s.stats.a.jokersUsed, s.stats.a.losses]).toEqual(['b', 1, 0]);
  });
  it('لا يوضع على خانة مغطاة ولا دون امتلاكه', () => {
    const g = game(); g.hands.a = [sp('joker')]; cover(g, 'a', 1);
    expect(code(() => play(g, 'a', { type: 'joker', slot: 0 }))).toBe('slot-covered');
    g.hands.a = [];
    expect(code(() => play(g, 'a', { type: 'joker', slot: 1 }))).toBe('no-card');
  });
});

describe('الحرق', () => {
  it('يفرغ رقم الخصم', () => {
    const g = game(); g.hands.a = [sp('burn')]; cover(g, 'b', 4);
    const s = play(g, 'a', { type: 'burn', slot: 3 });
    expect(s.boards.b[3]).toBeNull();
    expect([s.stats.a.burnsUsed, s.turn]).toEqual([1, 'b']);
    expect(s.hands.a).toHaveLength(0);
  });
  it('لا يصيب الخانة الفارغة ولا الجوكر ولا لوحتك', () => {
    const g = game(); g.hands.a = [sp('burn')]; cover(g, 'a', 2);
    g.boards.b[0] = sp('joker') as Slot;
    expect(code(() => play(g, 'a', { type: 'burn', slot: 1 }))).toBe('slot-empty');
    expect(code(() => play(g, 'a', { type: 'burn', slot: 0 }))).toBe('joker-immune');
  });
});

describe('الحماية اليدوية', () => {
  const dup = () => {
    const g = game([n(6)]); cover(g, 'a', 6); g.hands.a = [sp('shield')];
    return play(g, 'a', { type: 'draw' });
  };
  const burnAttack = () => {
    const g = game(); g.hands.a = [sp('burn')]; g.hands.b = [sp('shield')]; cover(g, 'b', 8);
    return play(g, 'a', { type: 'burn', slot: 7 });
  };
  it('المكرر يوقف المباراة حتى يقرر اللاعب', () => {
    const s = dup();
    expect(s.pending).toMatchObject({ type: 'duplicate', defender: 'a', number: 6 });
    expect([s.turn, s.stats.a.losses]).toEqual(['a', 0]);
    expect(code(() => play(s, 'a', { type: 'draw' }))).toBe('pending');
    expect(code(() => play(s, 'b', { type: 'draw' }))).toBe('pending');
    expect(code(() => play(s, 'b', { type: 'shield', use: true }))).toBe('not-defender');
  });
  it('قبول الحماية من المكرر', () => {
    const s = play(dup(), 'a', { type: 'shield', use: true });
    expect(s.boards.a[5]).not.toBeNull();
    expect([s.stats.a.losses, s.stats.a.shieldsUsed, s.hands.a.length, s.turn]).toEqual([0, 1, 0, 'b']);
  });
  it('رفضها يطبق العقوبة ويبقي البطاقة', () => {
    const s = play(dup(), 'a', { type: 'shield', use: false });
    expect([s.stats.a.losses, s.hands.a.length, s.turn]).toEqual([6, 1, 'b']);
    expect(s.boards.a[5]).toBeNull();
  });
  it('قبول الحماية من الحرق يستهلك البطاقتين', () => {
    const s = play(burnAttack(), 'b', { type: 'shield', use: true });
    expect(s.boards.b[7]).not.toBeNull();
    expect([s.hands.a.length, s.hands.b.length, s.turn]).toEqual([0, 0, 'b']);
  });
  it('رفض الحماية من الحرق', () => {
    const s = play(burnAttack(), 'b', { type: 'shield', use: false });
    expect(s.boards.b[7]).toBeNull();
    expect([s.hands.b.length, s.turn]).toEqual([1, 'b']);
  });
});

describe('قاتل الجوكر', () => {
  it('يلغي الجوكر بعد عدة أدوار', () => {
    let s = game([sp('killer'), n(1), n(2), n(3)]);
    s.hands.b = [sp('joker')];
    s = play(s, 'a', { type: 'draw' });
    s = play(s, 'b', { type: 'joker', slot: 4 });
    s = play(s, 'a', { type: 'draw' });
    s = play(s, 'b', { type: 'draw' });
    s = play(s, 'a', { type: 'draw' });
    s = play(s, 'b', { type: 'draw' });
    s = play(s, 'a', { type: 'killer', slot: 4 });
    expect(s.boards.b[4]).toBeNull();
    expect(s.stats.a.killersUsed).toBe(1);
  });
  it('يتطلب جوكراً على لوحة الخصم', () => {
    const g = game(); g.hands.a = [sp('killer')]; cover(g, 'b', 1);
    expect(code(() => play(g, 'a', { type: 'killer', slot: 0 }))).toBe('no-joker');
    expect(code(() => play(g, 'a', { type: 'killer', slot: 1 }))).toBe('no-joker');
  });
});

describe('الفوز والتعادل', () => {
  it('تغطية التسع تفوز مباشرة', () => {
    const g = game([n(9)]); cover(g, 'a', 1, 2, 3, 4, 5, 6, 7, 8);
    const s = play(g, 'a', { type: 'draw' });
    expect(s.result).toMatchObject({ winner: 'a', reason: 'full-board' });
    expect(code(() => play(s, 'b', { type: 'draw' }))).toBe('finished');
  });
  it('الفوز المباشر بالجوكر', () => {
    const g = game(); cover(g, 'a', 1, 2, 3, 4, 5, 6, 7, 8); g.hands.a = [sp('joker')];
    expect(play(g, 'a', { type: 'joker', slot: 8 }).result?.winner).toBe('a');
  });
  it('نفاد الرزمة: الأكثر تغطية يفوز والجوكر محسوب', () => {
    const g = game([n(2)], 0); cover(g, 'b', 1); g.boards.b[2] = sp('joker') as Slot;
    const s = play(g, 'a', { type: 'draw' });
    expect(s.result).toMatchObject({ winner: 'b', reason: 'deck-empty', covered: { a: 1, b: 2 } });
  });
  it('التعادل بغض النظر عن الخسائر والبطاقات المتبقية', () => {
    const g = game([n(2)], 0); cover(g, 'b', 1); g.stats.b.losses = 40; g.hands.b = [sp('joker')];
    expect(play(g, 'a', { type: 'draw' }).result).toMatchObject({ winner: null, reason: 'deck-empty' });
  });
  it('آخر ورقة مع حماية: ينتظر القرار ثم تنتهي', () => {
    const g = game([n(2)], 0); cover(g, 'a', 2); g.hands.a = [sp('shield')];
    const s = play(g, 'a', { type: 'draw' });
    expect(s.status).toBe('playing');
    expect(play(s, 'a', { type: 'shield', use: true }).result).toMatchObject({ winner: 'a', reason: 'deck-empty' });
  });
  it('المغادرة تنهي المباراة بلا فائز', () => {
    expect(abandon(game()).state.result).toMatchObject({ winner: null, reason: 'abandoned' });
  });
});

describe('منع الحركات غير القانونية', () => {
  it('خارج الدور، غريب، خانة أو حركة فاسدة', () => {
    const g = game(); g.hands.a = [sp('joker')];
    expect(code(() => play(g, 'b', { type: 'draw' }))).toBe('not-your-turn');
    expect(code(() => play(g, 'z', { type: 'draw' }))).toBe('not-player');
    for (const slot of [-1, 9, 1.5, NaN, '0' as unknown as number]) {
      expect(code(() => play(g, 'a', { type: 'joker', slot }))).toBe('bad-slot');
    }
    expect(code(() => play(g, 'a', { type: 'win' } as unknown as Action))).toBe('bad-action');
    expect(code(() => play(g, 'a', { type: 'shield', use: true }))).toBe('no-pending');
  });
  it('الحركة المرفوضة لا تغير الحالة', () => {
    const g = game(); const before = JSON.stringify(g);
    code(() => play(g, 'a', { type: 'burn', slot: 0 }));
    expect(JSON.stringify(g)).toBe(before);
  });
});

describe('مباريات عشوائية كاملة', () => {
  it('300 مباراة: البطاقات الـ44 محفوظة وكل مباراة تنتهي', () => {
    let seed = 7;
    const rnd = (m: number) => ((seed = (seed * 48271) % 2147483647) % m);
    const ends = new Set<string>();
    for (let g = 0; g < 300; g++) {
      let s = createGame(['a', 'b'], shuffle(buildDeck(), rnd), 'a').state;
      let steps = 0;
      while (s.status === 'playing') {
        const who = s.pending ? s.pending.defender : s.turn;
        const options: Action[] = s.pending
          ? [{ type: 'shield', use: true }, { type: 'shield', use: false }]
          : [{ type: 'draw' }];
        if (!s.pending) {
          for (let slot = 0; slot < 9; slot++) {
            for (const type of ['joker', 'burn', 'killer'] as const) {
              try { applyAction(s, who, { type, slot }); options.push({ type, slot }); } catch { /* غير قانونية */ }
            }
          }
        }
        s = applyAction(s, who, options[rnd(options.length)]).state;
        const all = [
          ...s.deck, ...s.discard, ...s.hands.a, ...s.hands.b,
          ...[...s.boards.a, ...s.boards.b].filter(Boolean),
          ...(s.pending ? [s.pending.card] : []),
        ];
        expect(new Set(all.map((c) => c!.id)).size).toBe(44);
        expect(all).toHaveLength(44);
        expect(++steps).toBeLessThan(200);
      }
      expect(s.result!.covered.a).toBe(coveredCount(s.boards.a));
      ends.add(`${s.result!.reason}:${s.result!.winner}`);
    }
    expect(ends.has('deck-empty:null')).toBe(true);
    expect(ends.size).toBeGreaterThanOrEqual(3);
  }, 60_000);
});
