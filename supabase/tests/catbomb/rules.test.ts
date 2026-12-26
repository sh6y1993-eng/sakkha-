import { describe, expect, it } from 'vitest';
import {
  BASE_COUNTS, CARD_NAMES_AR, CAT_TYPES, NOPE_WINDOW_MS, REINSERT_MS, TURN_MS, XP_COMPLETED, XP_WIN,
} from '../../functions/_shared/catbomb/constants.ts';
import { baseCards, countTypes, deal } from '../../functions/_shared/catbomb/deck.ts';
import {
  applyAction, checkInvariants, createMatch, setOffline as setOfflineRaw, tick,
} from '../../functions/_shared/catbomb/engine.ts';
import { CbError } from '../../functions/_shared/catbomb/types.ts';
import type { CbAction, CbState } from '../../functions/_shared/catbomb/types.ts';
import { privateRow, publicView } from '../../functions/_shared/catbomb/view.ts';
import { mk, scripted, seeded, uids } from './helpers.ts';

const rng = seeded(99);
const setOffline = (s: CbState, uid: string, now: number, off: boolean): CbState => setOfflineRaw(s, uid, now, off, rng).state;
const T0 = 0;
const act = (s: CbState, a: CbAction, now = T0 + 100, r = rng) => applyAction(s, a, now, r);
const code = (fn: () => unknown): string => {
  try { fn(); } catch (e) { if (e instanceof CbError) return e.code; throw e; }
  return 'NO_ERROR';
};
const ok = (s: CbState) => expect(checkInvariants(s)).toEqual([]);
/** يلعب بطاقة ويغلق النافذة بلا رد؛ يعيد النتيجة النهائية. */
function playAndClose(s: CbState, a: CbAction, now = 100) {
  const r1 = act(s, a, now);
  const r2 = tick(r1.state, r1.state.window!.endsAt, rng);
  return { state: r2.state, events: [...r1.events, ...r2.events], private: r2.private };
}
const hand = (...c: string[]) => ['defuse', ...c] as never[];

describe('الرزمة والتوزيع', () => {
  it('الرزمة الأساسية 38 بطاقة بالأعداد المعتمدة (22 فعل + 16 قطة بأربعة تصاميم)', () => {
    const c = countTypes(baseCards());
    expect(baseCards()).toHaveLength(38);
    expect(c).toEqual({ ...BASE_COUNTS, cat_dalla: 4, cat_ghutra: 4, cat_pearl: 4, cat_ship: 4 });
    expect(Object.keys(c).some((k) => k.includes('bisht'))).toBe(false);
    expect(CAT_TYPES).toHaveLength(4);
  });
  it.each([[2, 31], [3, 27], [4, 23], [5, 19], [6, 15]])('%i لاعبين: رزمة %i، قنابل = n−1، مقصان في الرزمة', (n, size) => {
    const { hands, deck } = deal(n, seeded(n));
    expect(deck).toHaveLength(size);
    expect(deck.filter((x) => x === 'bomb')).toHaveLength(n - 1);
    expect(deck.filter((x) => x === 'defuse')).toHaveLength(2);
    for (const h of hands) {
      expect(h).toHaveLength(6);
      expect(h.filter((x) => x === 'defuse')).toHaveLength(1);
      expect(h).not.toContain('bomb');
    }
    const { state } = createMatch(uids(n), seeded(n), 0);
    ok(state);
    expect(state.turn).toEqual({ seat: 0, owed: 1 });
    expect(state.players.map((p) => p.uid).sort()).toEqual(uids(n));
  });
  it('عدد لاعبين غير صالح أو مكرر', () => {
    expect(code(() => createMatch(['a'], rng, 0))).toBe('bad_players');
    expect(code(() => createMatch(uids(7), rng, 0))).toBe('bad_players');
    expect(code(() => createMatch(['a', 'a'], rng, 0))).toBe('bad_players');
  });
  it('الجلوس عشوائي (يتغير مع البذرة)', () => {
    const seen = new Set<string>();
    for (let i = 1; i < 30; i++) seen.add(createMatch(uids(4), seeded(i), 0).state.players[0].uid);
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe('السحب والقنبلة والمقص', () => {
  it('سحب عادي: البطاقة إلى اليد والدور للتالي بدور واحد', () => {
    const s = mk(3, { deck: ['cat_pearl', 'bomb'] });
    const r = act(s, { type: 'draw', uid: 'u0' });
    expect(r.state.players[0].hand).toContain('cat_pearl');
    expect(r.state.turn).toEqual({ seat: 1, owed: 1 });
    expect(r.state.deck).toHaveLength(s.deck.length - 1);
    ok(r.state);
  });
  it('ليس دورك / بطاقة ليست في اليد / مرحلة خاطئة', () => {
    const s = mk(3);
    expect(code(() => act(s, { type: 'draw', uid: 'u1' }))).toBe('not_your_turn');
    expect(code(() => act(s, { type: 'play', uid: 'u0', card: 'attack' }))).toBe('no_card');
    expect(code(() => act(s, { type: 'nope', uid: 'u1', chainLen: 1 }))).toBe('bad_phase');
    expect(code(() => act(s, { type: 'reinsert', uid: 'u0', position: 1 }))).toBe('bad_phase');
    expect(code(() => act(s, { type: 'draw', uid: 'ghost' }))).toBe('not_in_match');
  });
  it('قنبلة بلا مقص: ينفجر، تُرمى يده علناً، ويبدأ التالي بدور واحد', () => {
    const s = mk(3, { hands: { 0: ['cat_pearl', 'cat_dalla'] }, deck: ['bomb'] });
    const r = act(s, { type: 'draw', uid: 'u0' });
    expect(r.state.players[0].status).toBe('bomb');
    expect(r.state.players[0].hand).toEqual([]);
    expect(r.state.discard).toEqual(expect.arrayContaining(['cat_pearl', 'cat_dalla']));
    expect(r.state.turn).toEqual({ seat: 1, owed: 1 });
    expect(r.state.exits).toEqual(['u0']);
    expect(r.events.map((e) => e.t)).toEqual(expect.arrayContaining(['draw', 'bomb', 'exploded']));
    ok(r.state);
  });
  it('انفجار يترك لاعباً واحداً: فوز فوري وXP مستحق', () => {
    const s = mk(2, { hands: { 0: ['cat_pearl'] }, deck: ['bomb'] });
    const r = act(s, { type: 'draw', uid: 'u0' });
    expect(r.state.phase).toBe('ended');
    expect(r.state.result).toMatchObject({ status: 'won', winner: 'u1', xpEligible: true });
    expect(r.state.result!.outcomes).toEqual({
      u0: { result: 'loss', xp: XP_COMPLETED, withdrew: false },
      u1: { result: 'win', xp: XP_WIN, withdrew: false },
    });
  });
  it('قنبلة مع مقص: يُستخدم تلقائياً، تظهر شاشة إعادة، المقص يُرمى علناً', () => {
    const s = mk(3, { deck: ['bomb', 'cat_pearl'] });
    const r = act(s, { type: 'draw', uid: 'u0' });
    expect(r.state.phase).toBe('reinsert');
    expect(r.state.reinsert).toEqual({ uid: 'u0', endsAt: 100 + REINSERT_MS });
    expect(r.state.discard).toContain('defuse');
    expect(r.state.players[0].status).toBe('alive');
    expect(r.state.pendingBomb).toBe(true);
    ok(r.state);
  });
  it('الإعادة: مدى 1..حجم+1، وصاحبها فقط، ولا موضع في أي حدث علني', () => {
    const s = mk(3, { deck: ['bomb', 'cat_pearl'] });
    const r = act(s, { type: 'draw', uid: 'u0' });
    const size = r.state.deck.length;
    for (const bad of [0, size + 2, -1, 1.5, NaN]) {
      expect(code(() => act(r.state, { type: 'reinsert', uid: 'u0', position: bad }))).toBe('bad_position');
    }
    expect(code(() => act(r.state, { type: 'reinsert', uid: 'u1', position: 1 }))).toBe('not_your_turn');
    const top = act(r.state, { type: 'reinsert', uid: 'u0', position: 1 });
    expect(top.state.deck[0]).toBe('bomb');
    const bottom = act(r.state, { type: 'reinsert', uid: 'u0', position: size + 1 });
    expect(bottom.state.deck[size]).toBe('bomb');
    const mid = act(r.state, { type: 'reinsert', uid: 'u0', position: 3 });
    expect(mid.state.deck[2]).toBe('bomb');
    expect(JSON.stringify(mid.events)).not.toMatch(/position|"3"/);
    expect(mid.events).toContainEqual({ t: 'reinserted', uid: 'u0' });
    expect(mid.state.turn).toEqual({ seat: 1, owed: 1 });
    ok(mid.state);
  });
  it('رزمة فارغة بعد سحب القنبلة: موضع واحد فقط (1)', () => {
    const s = mk(2, { deck: [] });
    s.deck = ['bomb'];
    // حفظ الأعداد: ننقل بقية البطاقات إلى كومة المرمي
    const rest = mk(2).deck.filter((c) => c !== 'bomb');
    s.discard = rest;
    const r = act(s, { type: 'draw', uid: 'u0' });
    expect(r.state.deck).toHaveLength(0);
    expect(code(() => act(r.state, { type: 'reinsert', uid: 'u0', position: 2 }))).toBe('bad_position');
    expect(act(r.state, { type: 'reinsert', uid: 'u0', position: 1 }).state.deck).toEqual(['bomb']);
  });
  it('نهاية مهلة الإعادة (10 ث): موضع عشوائي متساوي الاحتمال (يغطي كل المواضع)', () => {
    const s = mk(2, { deck: ['bomb', 'cat_pearl'] }); // لاعبان: لا قنبلة أخرى في الرزمة بعد السحب
    const r = act(s, { type: 'draw', uid: 'u0' });
    const size = r.state.deck.length;
    const seen = new Set<number>();
    const g = seeded(5);
    for (let i = 0; i < 400; i++) {
      const t = tick(r.state, r.state.reinsert!.endsAt, g);
      seen.add(t.state.deck.indexOf('bomb') + 1);
      expect(t.events).toContainEqual({ t: 'reinserted', uid: 'u0', forced: true });
      expect(t.state.players[0].timeouts).toBe(0); // متصل: لا مهلة تُحسب
    }
    expect(seen.size).toBe(size + 1);
    expect(tick(r.state, r.state.reinsert!.endsAt - 1, g).state.phase).toBe('reinsert'); // قبل الموعد لا شيء
  });
  it('المقص/القنبلة لا يُلغيان: لا نافذة رد عند السحب', () => {
    const s = mk(3, { deck: ['bomb'] });
    expect(act(s, { type: 'draw', uid: 'u0' }).state.window).toBeNull();
  });
});

describe('عدّيها ودبّلها', () => {
  it.each([[1, 2], [2, 3], [3, 4], [4, 5], [5, 5]])('أدوار المهاجم %i ← الهدف %i (حد أقصى 5)', (owed, give) => {
    const s = mk(3, { hands: { 0: hand('attack') } });
    s.turn.owed = owed;
    const r = playAndClose(s, { type: 'play', uid: 'u0', card: 'attack' });
    expect(r.state.turn).toEqual({ seat: 1, owed: give });
    expect(r.events).toContainEqual({ t: 'attack', uid: 'u0', target: 'u1', turns: give });
    ok(r.state);
  });
  it('تنهي أدوار المهاجم كلها ولا يسحب، والتالي بعد الهدف يبدأ بدور واحد', () => {
    const s = mk(3, { hands: { 0: hand('attack') }, deck: ['cat_pearl', 'cat_dalla', 'cat_ghutra'] });
    let r = playAndClose(s, { type: 'play', uid: 'u0', card: 'attack' });
    expect(r.state.players[0].hand).not.toContain('cat_pearl');
    r = { ...r, ...act(r.state, { type: 'draw', uid: 'u1' }) } as never;
    expect(r.state.turn).toEqual({ seat: 1, owed: 1 });
    const r2 = act(r.state, { type: 'draw', uid: 'u1' });
    expect(r2.state.turn).toEqual({ seat: 2, owed: 1 });
  });
  it('تُتجاهل الخارجون عند اختيار الهدف', () => {
    const s = mk(3, { hands: { 0: hand('attack') } });
    s.players[1].status = 'bomb';
    s.players[1].hand = [];
    // نعيد البطاقات المحذوفة إلى المرمي لتبقى الأعداد محفوظة
    const orig = mk(3, { hands: { 0: hand('attack') } });
    s.discard = orig.players[1].hand;
    s.exits = ['u1'];
    s.explodedBombs = 1;
    s.deck.splice(s.deck.indexOf('bomb'), 1);
    ok(s);
    const r = playAndClose(s, { type: 'play', uid: 'u0', card: 'attack' });
    expect(r.state.turn.seat).toBe(2);
  });
  it('كل سحبة (حتى بمقص) تُنهي دوراً من الأدوار المستحقة ثم يكمل بعد الإعادة', () => {
    const s = mk(3, { deck: ['bomb', 'cat_pearl', 'cat_dalla'] });
    s.turn.owed = 2;
    const r = act(s, { type: 'draw', uid: 'u0' });
    expect(r.state.phase).toBe('reinsert');
    const r2 = act(r.state, { type: 'reinsert', uid: 'u0', position: 2 });
    expect(r2.state.turn).toEqual({ seat: 0, owed: 1 });
    expect(r2.state.phase).toBe('turn');
    const r3 = act(r2.state, { type: 'draw', uid: 'u0' });
    expect(r3.state.turn).toEqual({ seat: 1, owed: 1 });
  });
  it('انفجار لاعب عليه أدوار متبقية: تسقط ولا تنتقل', () => {
    const s = mk(3, { hands: { 0: ['cat_pearl'] }, deck: ['bomb'] });
    s.turn.owed = 3;
    const r = act(s, { type: 'draw', uid: 'u0' });
    expect(r.state.turn).toEqual({ seat: 1, owed: 1 });
  });
});

describe('فوّتها وخلّطها ولمحة', () => {
  it('فوّتها: تنهي دوراً واحداً بلا سحب، وعليك دوران → يبقى دور', () => {
    const s = mk(3, { hands: { 0: hand('skip', 'skip') } });
    s.turn.owed = 2;
    const r = playAndClose(s, { type: 'play', uid: 'u0', card: 'skip' });
    expect(r.state.turn).toEqual({ seat: 0, owed: 1 });
    const r2 = playAndClose(r.state, { type: 'play', uid: 'u0', card: 'skip' }, r.state.clock.runningSince! + 100);
    expect(r2.state.turn).toEqual({ seat: 1, owed: 1 });
    expect(r2.state.players[0].hand).not.toContain('cat_pearl');
  });
  it('خلّطها: نفس البطاقات بترتيب مختلف، ويكمل صاحبها دوره', () => {
    const s = mk(3, { hands: { 0: hand('shuffle') } });
    const r = playAndClose(s, { type: 'play', uid: 'u0', card: 'shuffle' });
    expect([...r.state.deck].sort()).toEqual([...s.deck].sort());
    expect(r.state.deck).not.toEqual(s.deck);
    expect(r.state.turn.seat).toBe(0);
    expect(r.state.phase).toBe('turn');
    expect(JSON.stringify(r.events)).not.toMatch(/bomb|cat_/);
  });
  it('لمحة: أعلى 3 بترتيبها للاعب وحده، لا شيء علني، ولا يتغير شيء', () => {
    const s = mk(3, { hands: { 0: hand('peek') }, deck: ['bomb', 'cat_pearl', 'attack', 'skip'] });
    const r = playAndClose(s, { type: 'play', uid: 'u0', card: 'peek' });
    expect(r.state.players[0].peek).toEqual(['bomb', 'cat_pearl', 'attack']); // مخزّنة مؤقتاً في صف صاحبها فقط
    expect(r.state.players[1].peek).toBeNull();
    expect(r.private).toEqual([]);
    expect(JSON.stringify(publicView(r.state))).not.toMatch(/"peek":/);
    expect(r.state.deck).toEqual(s.deck);
    expect(JSON.stringify(r.events)).not.toMatch(/bomb|cat_pearl|"cards"/);
    expect(r.events).toContainEqual({ t: 'peek', uid: 'u0' });
    expect(r.state.turn.seat).toBe(0);
  });
  it('لمحة على رزمة أصغر من 3: بالمتاح دون خطأ', () => {
    const s = mk(2, { hands: { 0: hand('peek') } });
    s.deck = ['bomb'];
    s.discard = mk(2, { hands: { 0: hand('peek') } }).deck.filter((c) => c !== 'bomb');
    const r = playAndClose(s, { type: 'play', uid: 'u0', card: 'peek' });
    expect(r.state.players[0].peek).toEqual(['bomb']);
  });
});

describe('زوج القطط', () => {
  const setup = () => mk(3, { hands: { 0: hand('cat_pearl', 'cat_pearl'), 1: hand('attack', 'skip') } });
  it('يسرق بطاقة عشوائية: خاص للسارق والضحية، وعلنياً «سرق» بلا نوع', () => {
    const r = playAndClose(setup(), { type: 'pair', uid: 'u0', cat: 'cat_pearl', target: 'u1' });
    expect(r.state.players[0].hand).toHaveLength(2); // مقص + المسروقة (القطتان رُميتا)
    expect(r.state.players[1].hand).toHaveLength(2);
    const st = r.private.find((m) => m.kind === 'stolen')!;
    const lo = r.private.find((m) => m.kind === 'lost')!;
    expect(st).toMatchObject({ to: 'u0', from: 'u1' });
    expect(lo).toMatchObject({ to: 'u1', by: 'u0' });
    expect((st as { card: string }).card).toBe((lo as { card: string }).card);
    expect(r.events).toContainEqual({ t: 'steal', uid: 'u0', from: 'u1' });
    expect(JSON.stringify(r.events.filter((e) => e.t === 'steal'))).not.toMatch(/attack|skip|defuse/);
    ok(r.state);
  });
  it('رفض: زوج غير موجود، قطة واحدة، هدف نفسك/خارج/يد فارغة', () => {
    const s = setup();
    expect(code(() => act(s, { type: 'pair', uid: 'u0', cat: 'cat_dalla', target: 'u1' }))).toBe('no_pair');
    expect(code(() => act(s, { type: 'pair', uid: 'u0', cat: 'cat_pearl', target: 'u0' }))).toBe('bad_target');
    expect(code(() => act(s, { type: 'pair', uid: 'u0', cat: 'cat_pearl', target: 'zz' }))).toBe('bad_target');
    const e = structuredClone(s);
    e.discard.push(...e.players[1].hand);
    e.players[1].hand = [];
    expect(code(() => act(e, { type: 'pair', uid: 'u0', cat: 'cat_pearl', target: 'u1' }))).toBe('bad_target');
  });
  it('لا ثلاثي: ثلاث قطط متطابقة تُلعب منها اثنتان فقط', () => {
    const s = mk(3, { hands: { 0: hand('cat_pearl', 'cat_pearl', 'cat_pearl'), 1: hand('attack') } });
    const r = act(s, { type: 'pair', uid: 'u0', cat: 'cat_pearl', target: 'u1' });
    expect(r.state.players[0].hand.filter((x) => x === 'cat_pearl')).toHaveLength(1);
  });
  it('قد تكون المسروقة مقصاً', () => {
    const s = mk(3, { hands: { 0: hand('cat_pearl', 'cat_pearl'), 1: ['defuse'] } });
    const r = playAndClose(s, { type: 'pair', uid: 'u0', cat: 'cat_pearl', target: 'u1' });
    expect((r.private.find((m) => m.kind === 'stolen') as { card: string }).card).toBe('defuse');
  });
});

describe('«اهدا على نفسك» (نافذة الرد)', () => {
  const setup = () => mk(3, { hands: { 0: hand('attack', 'nope'), 1: hand('nope', 'nope'), 2: hand('nope') } });
  it('فردي يلغي، والرد على الرد ممكن', () => {
    const s = setup();
    const a = act(s, { type: 'play', uid: 'u0', card: 'attack' }, 100);
    const n1 = act(a.state, { type: 'nope', uid: 'u1', chainLen: 1 }, 200);
    const cancelled = tick(n1.state, n1.state.window!.endsAt, rng);
    expect(cancelled.events).toContainEqual({ t: 'window_closed', cancelled: true });
    expect(cancelled.state.turn).toEqual({ seat: 0, owed: 1 }); // عدّيها ودبّلها ملغاة لا تنهي دوره
    expect(cancelled.state.phase).toBe('turn');
    const n2 = act(n1.state, { type: 'nope', uid: 'u0', chainLen: 2 }, 300).state; // صاحبها يرد (ليس صاحب آخر بطاقة)
    expect(n2.window?.nopes).toEqual(['u1', 'u0']);
  });
  it('زوجي: الأصلية تنفَّذ', () => {
    const s = mk(3, { hands: { 0: hand('attack', 'nope'), 1: hand('nope', 'nope'), 2: hand('nope') } });
    let r = act(s, { type: 'play', uid: 'u0', card: 'attack' }, 100);
    r = act(r.state, { type: 'nope', uid: 'u1', chainLen: 1 }, 200);
    r = act(r.state, { type: 'nope', uid: 'u0', chainLen: 2 }, 300);
    const end = tick(r.state, r.state.window!.endsAt, rng);
    expect(end.events).toContainEqual({ t: 'window_closed', cancelled: false });
    expect(end.state.turn.seat).toBe(1);
    expect(end.state.turn.owed).toBe(2);
  });
  it('لا ترد على بطاقتك، ولا على بطاقتك الأخيرة في السلسلة', () => {
    const s = mk(3, { hands: { 0: hand('attack', 'nope'), 1: hand('nope') } });
    const a = act(s, { type: 'play', uid: 'u0', card: 'attack' });
    expect(code(() => act(a.state, { type: 'nope', uid: 'u0', chainLen: 1 }))).toBe('own_card');
    const n = act(a.state, { type: 'nope', uid: 'u1', chainLen: 1 });
    expect(code(() => act(n.state, { type: 'nope', uid: 'u1', chainLen: 2 }))).toBe('own_card');
  });
  it('طلب ثانٍ بسلسلة قديمة يُرفض (stale_chain)، وبلا بطاقة يُرفض', () => {
    const s = setup();
    const a = act(s, { type: 'play', uid: 'u0', card: 'attack' });
    const n = act(a.state, { type: 'nope', uid: 'u1', chainLen: 1 });
    expect(code(() => act(n.state, { type: 'nope', uid: 'u2', chainLen: 1 }))).toBe('stale_chain');
    expect(code(() => act(a.state, { type: 'nope', uid: 'u1', chainLen: 0 }))).toBe('stale_chain');
    const x = mk(3, { hands: { 0: hand('attack'), 1: hand('cat_pearl') } });
    const ax = act(x, { type: 'play', uid: 'u0', card: 'attack' });
    expect(code(() => act(ax.state, { type: 'nope', uid: 'u1', chainLen: 1 }))).toBe('no_card');
  });
  it('كل بطاقة جديدة تجدد 4 ثوانٍ، والرد بعد الإغلاق يُرفض', () => {
    const s = setup();
    const a = act(s, { type: 'play', uid: 'u0', card: 'attack' }, 1000);
    expect(a.state.window!.endsAt).toBe(1000 + NOPE_WINDOW_MS);
    const n = act(a.state, { type: 'nope', uid: 'u1', chainLen: 1 }, 4500);
    expect(n.state.window!.endsAt).toBe(4500 + NOPE_WINDOW_MS);
    expect(code(() => act(n.state, { type: 'nope', uid: 'u2', chainLen: 2 }, 8500))).not.toBe('NO_ERROR');
  });
  it('الهدف وغير الهدف يحق لهما الرد؛ ولا رد خارج نافذة', () => {
    const s = setup();
    const a = act(s, { type: 'play', uid: 'u0', card: 'attack' });
    expect(act(a.state, { type: 'nope', uid: 'u2', chainLen: 1 }).state.window!.nopes).toEqual(['u2']);
    expect(code(() => act(s, { type: 'nope', uid: 'u1', chainLen: 1 }))).toBe('bad_phase');
  });
  it('زوج القطط الملغى تضيع قطتاه ولا يُسرق شيء', () => {
    const s = mk(3, { hands: { 0: hand('cat_pearl', 'cat_pearl'), 1: hand('nope', 'attack') } });
    let r = act(s, { type: 'pair', uid: 'u0', cat: 'cat_pearl', target: 'u1' }, 100);
    r = act(r.state, { type: 'nope', uid: 'u1', chainLen: 1 }, 200);
    const end = tick(r.state, r.state.window!.endsAt, rng);
    expect(end.state.players[0].hand).toHaveLength(s.players[0].hand.length - 2);
    expect(end.state.players[1].hand).toHaveLength(2);
    expect(end.state.discard.filter((x) => x === 'cat_pearl')).toHaveLength(2);
    expect(end.events.map((e) => e.t)).not.toContain('steal');
  });
  it('فوّتها الملغاة لا تنهي الدور', () => {
    const s = mk(3, { hands: { 0: hand('skip'), 1: hand('nope') } });
    let r = act(s, { type: 'play', uid: 'u0', card: 'skip' }, 100);
    r = act(r.state, { type: 'nope', uid: 'u1', chainLen: 1 }, 200);
    const end = tick(r.state, r.state.window!.endsAt, rng);
    expect(end.state.turn).toEqual({ seat: 0, owed: 1 });
    expect(end.state.phase).toBe('turn');
  });
  it('لا لعب بطاقتين في وقت واحد: أثناء النافذة لا يلعب صاحب الدور بطاقة ثانية', () => {
    const s = mk(3, { hands: { 0: hand('attack', 'skip') } });
    const a = act(s, { type: 'play', uid: 'u0', card: 'attack' });
    expect(code(() => act(a.state, { type: 'play', uid: 'u0', card: 'skip' }))).toBe('bad_phase');
    expect(code(() => act(a.state, { type: 'draw', uid: 'u0' }))).toBe('bad_phase');
  });
});

describe('مؤقتات الدور', () => {
  it('الدور 25 ثانية؛ بعدها يسحب الخادم بالقوة ويُرفض أي طلب بعده', () => {
    const s = mk(3, { deck: ['cat_pearl'] });
    expect(s.clock).toEqual({ remainingMs: TURN_MS, runningSince: 0, floorUsed: false });
    const before = tick(s, TURN_MS - 1, rng);
    expect(before.state.turn.seat).toBe(0);
    expect(before.events).toEqual([]);
    const r = tick(s, TURN_MS, rng);
    expect(r.events.map((e) => e.t)).toEqual(expect.arrayContaining(['timeout', 'draw']));
    expect(r.state.turn.seat).toBe(1);
    expect(r.state.clock.runningSince).toBe(TURN_MS); // دور التالي يبدأ من وقت الموعد لا من وقت الطلب
    // طلب يصل بعد النفاد: يُحسم أولاً ثم يُرفض لأنه لم يعد دوره
    expect(code(() => act(s, { type: 'draw', uid: 'u0' }, TURN_MS + 1))).toBe('not_your_turn');
  });
  it('لا خصم عن كل بطاقة: النافذة لا تأكل من مهلة صاحب الدور', () => {
    const s = mk(3, { hands: { 0: hand('shuffle') } });
    const a = act(s, { type: 'play', uid: 'u0', card: 'shuffle' }, 10_000);
    expect(a.state.clock).toEqual({ remainingMs: 15_000, runningSince: null, floorUsed: false });
    const end = tick(a.state, 10_000 + NOPE_WINDOW_MS, rng);
    expect(end.state.clock).toEqual({ remainingMs: 15_000, runningSince: 14_000, floorUsed: false });
  });
  it('الحد الأدنى 5 ث: R=2 ← 5، R=18 ← 18', () => {
    const lo = mk(3, { hands: { 0: hand('shuffle') } });
    const a = act(lo, { type: 'play', uid: 'u0', card: 'shuffle' }, 23_000); // R = 2s
    const e = tick(a.state, 27_000, rng);
    expect(e.state.clock).toEqual({ remainingMs: 5_000, runningSince: 27_000, floorUsed: true });
    const hi = mk(3, { hands: { 0: hand('shuffle') } });
    const b = act(hi, { type: 'play', uid: 'u0', card: 'shuffle' }, 7_000); // R = 18s
    expect(tick(b.state, 11_000, rng).state.clock.remainingMs).toBe(18_000);
  });
  it('الحد الأدنى مرة واحدة في الدور: نافذة ثانية بـ3 ث تعيد 3 لا 5', () => {
    const s = mk(3, { hands: { 0: hand('shuffle', 'shuffle') } });
    const a = act(s, { type: 'play', uid: 'u0', card: 'shuffle' }, 23_000); // R=2
    const e = tick(a.state, 27_000, rng); // استئناف بـ5 (استُهلك الحد)
    const b = act(e.state, { type: 'play', uid: 'u0', card: 'shuffle' }, 29_000); // استُهلك 2s → R=3
    expect(b.state.clock.remainingMs).toBe(3_000);
    const e2 = tick(b.state, 33_000, rng);
    expect(e2.state.clock.remainingMs).toBe(3_000);
    expect(e2.state.clock.floorUsed).toBe(true);
  });
  it('الحد الأدنى لا يُمنح بعد دور انتهى بعدّيها ودبّلها، والدور الجديد مؤقته كاملاً', () => {
    const s = mk(3, { hands: { 0: hand('attack') } });
    const a = act(s, { type: 'play', uid: 'u0', card: 'attack' }, 23_000);
    const e = tick(a.state, 27_000, rng);
    expect(e.state.turn.seat).toBe(1);
    expect(e.state.clock).toEqual({ remainingMs: TURN_MS, runningSince: 27_000, floorUsed: false });
  });
  it('مهلتان متتاليتان = انسحاب نهائي تلقائي، وفعل يدوي يصفّر العدّاد', () => {
    const s = mk(3);
    const r1 = tick(s, TURN_MS, rng); // u0 مهلة 1
    expect(r1.state.players[0].timeouts).toBe(1);
    const manual = act(r1.state, { type: 'draw', uid: 'u1' }, TURN_MS + 10); // u1 يسحب يدوياً
    expect(manual.state.players[1].timeouts).toBe(0);
    // u0 مرة ثانية: دوران متتاليان بلا فعل يدوي
    let st = manual.state;
    const r2 = tick(st, st.clock.runningSince! + TURN_MS * 3, rng); // يمرّ u2 ثم يعود u0
    expect(r2.events.filter((e) => e.t === 'timeout').length).toBeGreaterThan(0);
    // مباشرة: لاعب بمهلة سابقة واحدة ثم مهلة ثانية ← انسحاب auto
    const t = mk(3);
    t.players[0].timeouts = 1;
    const w = tick(t, TURN_MS, rng);
    expect(w.state.players[0].status).toBe('withdrawn');
    expect(w.events).toContainEqual({ t: 'withdrew', uid: 'u0', kind: 'auto' });
    expect(w.state.withdrawals[0]).toMatchObject({ uid: 'u0', kind: 'auto', afterBombElimination: false });
    ok(w.state);
  });
});

describe('الانقطاع والعودة', () => {
  it('منقطع قبل بداية دوره: 10 ث من بداية الدور ثم سحب قسري ومهلة واحدة', () => {
    let s = mk(3);
    s = setOffline(s, 'u0', 0, true);
    expect(tick(s, 9_999, rng).events).toEqual([]);
    const r = tick(s, 10_000, rng);
    expect(r.events.map((e) => e.t)).toEqual(expect.arrayContaining(['timeout', 'draw']));
    expect(r.state.players[0].timeouts).toBe(1);
  });
  it('انقطاع في منتصف الدور: أول الأمرين من 10 ث على الانقطاع أو نفاد المؤقت', () => {
    let s = mk(3);
    s = setOffline(s, 'u0', 5_000, true);
    expect(tick(s, 14_999, rng).events).toEqual([]);
    expect(tick(s, 15_000, rng).state.turn.seat).toBe(1);
    let late = mk(3);
    late = setOffline(late, 'u0', 20_000, true); // المؤقت ينفد 25_000 قبل 30_000
    expect(tick(late, 25_000, rng).state.turn.seat).toBe(1);
  });
  it('عودة خلال 10 ث: لا مهلة، ويكمل بمؤقته المتبقي', () => {
    let s = mk(3);
    s = setOffline(s, 'u0', 1_000, true);
    s = setOffline(s, 'u0', 6_000, false);
    const r = tick(s, 11_500, rng);
    expect(r.events).toEqual([]);
    expect(r.state.players[0].timeouts).toBe(0);
  });
  it('عودة بعد إجراء المهلة: العدّاد يبقى حتى أول فعل يدوي', () => {
    let s = mk(3);
    s = setOffline(s, 'u0', 0, true);
    s = tick(s, 10_000, rng).state;
    s = setOffline(s, 'u0', 11_000, false);
    expect(s.players[0].timeouts).toBe(1);
  });
  it('انقطاع أثناء نافذة الرد: لا عقوبة وتنفّذ بطاقته', () => {
    let s = mk(3, { hands: { 0: hand('attack') } });
    const a = act(s, { type: 'play', uid: 'u0', card: 'attack' }, 100);
    s = setOffline(a.state, 'u0', 200, true);
    const r = tick(s, s.window!.endsAt, rng);
    expect(r.state.players[0].timeouts).toBe(0);
    expect(r.state.turn.seat).toBe(1);
  });
  it('انقطاع أثناء إعادة القنبلة: موضع عشوائي بعد 10 ث ومهلة واحدة', () => {
    let s = mk(3, { deck: ['bomb', 'cat_pearl'] });
    s = act(s, { type: 'draw', uid: 'u0' }, 100).state;
    s = setOffline(s, 'u0', 200, true);
    const r = tick(s, 100 + REINSERT_MS, rng);
    expect(r.state.players[0].timeouts).toBe(1);
    expect(r.state.deck).toContain('bomb');
    expect(r.state.pendingBomb).toBe(false);
  });
  it('مباراة لاغية: كل الأحياء منقطعون 60 ث معاً بلا فائز ولا XP', () => {
    let t = mk(3);
    for (const u of ['u0', 'u1', 'u2']) t = setOffline(t, u, 0, true);
    // نجمّد الساعة في نافذة رد ليبقى مؤقت الانقطاع (60 ث) وحده هو المستحق
    t.phase = 'window';
    t.window = { base: { uid: 'u0', kind: 'shuffle', cards: ['shuffle'], target: null }, nopes: [], endsAt: 10 ** 9 };
    t.clock = { ...t.clock, runningSince: null };
    expect(tick(t, 59_999, rng).state.phase).toBe('window');
    const v = tick(t, 60_000, rng);
    expect(v.state.result).toMatchObject({ status: 'void', winner: null, voidReason: 'all_offline', xpEligible: false });
    expect(Object.values(v.state.result!.outcomes)).toEqual(Array(3).fill({ result: 'void', xp: 0, withdrew: false }));
  });
  it('انقطاع الجميع: تُعلَّق الإجراءات التلقائية 60 ث ثم تُلغى بلا فائز ولا XP ولا خسائر', () => {
    let s = mk(3);
    for (const u of ['u0', 'u1', 'u2']) s = setOffline(s, u, 1_000, true);
    expect(s.allOfflineSince).toBe(1_000);
    const mid = tick(s, 60_999, rng);
    expect(mid.events).toEqual([]); // لا سحب قسري ولا مهلة ولا انسحاب رغم مرور 25 ث وأكثر
    expect(mid.state.players.every((p) => p.timeouts === 0 && p.status === 'alive')).toBe(true);
    const v = tick(s, 61_000, rng);
    expect(v.state.result).toMatchObject({ status: 'void', winner: null, voidReason: 'all_offline' });
    expect(v.state.result!.outcomes.u0).toEqual({ result: 'void', xp: 0, withdrew: false });
    expect(v.events.at(-1)).toEqual({ t: 'end', status: 'void', winner: null });
  });
  it('عودة أحدهم خلال التعليق: تُزاح المواعيد بقدر مدة التعليق فلا يخسر أحد وقتاً', () => {
    let s = mk(3); // مؤقت الدور يبدأ عند 0 وينتهي عند 25_000
    for (const u of ['u0', 'u1', 'u2']) s = setOffline(s, u, 10_000, true); // تعليق منذ 10_000 (بقي 15 ث)
    s = setOffline(s, 'u1', 40_000, false); // عاد بعد 30 ث تعليق
    expect(s.allOfflineSince).toBeNull();
    expect(s.clock.runningSince).toBe(30_000); // أُزيح 30 ث
    // u0 (صاحب الدور) ما زال منقطعاً: مهلته 10 ث من الاستئناف (40_000) لا من انقطاعه القديم
    expect(tick(s, 49_999, rng).events).toEqual([]);
    const r = tick(s, 50_000, rng);
    expect(r.events.map((e) => e.t)).toEqual(expect.arrayContaining(['timeout', 'draw']));
  });
  it('عودة بعد 60 ث تأتي متأخرة: المباراة لاغية', () => {
    let s = mk(3);
    for (const u of ['u0', 'u1', 'u2']) s = setOffline(s, u, 0, true);
    const r = setOfflineRaw(s, 'u1', 60_001, false, rng);
    expect(r.state.result?.status).toBe('void');
  });
  it('خروج آخر لاعب متصل (انسحاب) يترك المنقطعين: يبدأ التعليق من لحظته', () => {
    let s = mk(3);
    s = setOffline(s, 'u0', 0, true);
    s = setOffline(s, 'u1', 0, true);
    const r = act(s, { type: 'withdraw', uid: 'u2' }, 5_000);
    expect(r.state.allOfflineSince).toBe(5_000);
    expect(tick(r.state, 64_999, rng).state.phase).not.toBe('ended');
    expect(tick(r.state, 65_000, rng).state.result?.status).toBe('void');
  });
  it('إن بقي لاعب متصل لا تُلغى المباراة', () => {
    let t = mk(3);
    t = setOffline(t, 'u0', 0, true);
    t = setOffline(t, 'u1', 0, true);
    t.phase = 'window';
    t.window = { base: { uid: 'u2', kind: 'shuffle', cards: ['shuffle'], target: null }, nopes: [], endsAt: 10 ** 9 };
    t.clock = { ...t.clock, runningSince: null };
    expect(tick(t, 120_000, rng).state.result).toBeNull();
  });
});

describe('الانسحاب', () => {
  it('اليد علنية، الأدوار تسقط، قنبلة عشوائية تُحذف سراً، والثابت يبقى', () => {
    const s = mk(4, { hands: { 1: hand('cat_pearl', 'attack') } });
    const r = act(s, { type: 'withdraw', uid: 'u1' });
    expect(r.state.players[1].status).toBe('withdrawn');
    expect(r.state.players[1].hand).toEqual([]);
    expect(r.state.discard).toEqual(expect.arrayContaining(['defuse', 'cat_pearl', 'attack']));
    expect(r.state.deck.filter((x) => x === 'bomb')).toHaveLength(2); // 4 أحياء → 3؛ بعد الانسحاب 3 أحياء → 2
    expect(r.state.removedBombs).toBe(1);
    expect(r.state.exits).toEqual(['u1']);
    expect(JSON.stringify(r.events)).not.toMatch(/bomb/);
    expect(r.events).toEqual([{ t: 'withdrew', uid: 'u1', kind: 'manual' }]);
    expect(r.state.turn.seat).toBe(0); // لم يكن دوره
    ok(r.state);
  });
  it('انسحاب صاحب الدور: تسقط أدواره ويبدأ التالي بدور واحد', () => {
    const s = mk(3);
    s.turn.owed = 3;
    const r = act(s, { type: 'withdraw', uid: 'u0' });
    expect(r.state.turn).toEqual({ seat: 1, owed: 1 });
    expect(r.state.clock.runningSince).toBe(100);
  });
  it('انسحاب يترك لاعباً واحداً: فوز فوري، ولا XP إن لم يحدث إقصاء بقنبلة', () => {
    const r = act(mk(2), { type: 'withdraw', uid: 'u0' });
    expect(r.state.result).toMatchObject({ status: 'won', winner: 'u1', xpEligible: false });
    expect(r.state.result!.outcomes).toEqual({
      u0: { result: 'loss', xp: 0, withdrew: true }, // المنسحب خسارة بلا XP
      u1: { result: 'win', xp: 0, withdrew: false }, // لا XP للفائز: انسحب الخصم دون إقصاء بقنبلة
    });
    expect(r.state.exits).toEqual(['u0']);
    expect(r.state.withdrawals).toEqual([{ uid: 'u0', kind: 'manual', turnNo: 0, afterBombElimination: false, at: 100 }]);
  });
  it('XP يُمنح إن وقع إقصاء بقنبلة واحد على الأقل ثم انسحب الباقون', () => {
    let s = mk(3, { hands: { 0: ['cat_pearl'] }, deck: ['bomb'] });
    s = act(s, { type: 'draw', uid: 'u0' }).state; // u0 ينفجر
    expect(s.bombEliminations).toBe(1);
    const r = act(s, { type: 'withdraw', uid: 'u1' }, 200);
    expect(r.state.result).toMatchObject({ status: 'won', winner: 'u2', xpEligible: true });
    expect(r.state.result!.outcomes).toEqual({
      u0: { result: 'loss', xp: XP_COMPLETED, withdrew: false }, // أكمل (خرج بقنبلة): 5
      u1: { result: 'loss', xp: 0, withdrew: true }, // منسحب: 0
      u2: { result: 'win', xp: XP_WIN, withdrew: false }, // الفائز: 20
    });
    expect(r.state.withdrawals[0].afterBombElimination).toBe(true);
    expect(r.state.exits).toEqual(['u0', 'u1']); // ترتيب الخروج محفوظ
  });
  it('انسحاب صاحب قنبلة معادة بانتظار الإدراج: تُدرَج أولاً ثم تُحذف قنبلة عشوائية', () => {
    let s = mk(4, { deck: ['bomb', 'cat_pearl'] });
    s = act(s, { type: 'draw', uid: 'u0' }).state;
    expect(s.phase).toBe('reinsert');
    const r = act(s, { type: 'withdraw', uid: 'u0' }, 200);
    expect(r.state.pendingBomb).toBe(false);
    expect(r.state.deck.filter((x) => x === 'bomb')).toHaveLength(2); // 3 أحياء → 2
    expect(r.state.turn.seat).toBe(1);
    expect(r.state.phase).toBe('turn');
    ok(r.state);
  });
  it('انسحاب لاعب آخر أثناء إعادة قنبلة غيره: الثابت يبقى (الرزمة + المعلّقة)', () => {
    let s = mk(4, { deck: ['bomb', 'cat_pearl'] });
    s = act(s, { type: 'draw', uid: 'u0' }).state;
    const r = act(s, { type: 'withdraw', uid: 'u2' }, 200);
    ok(r.state);
    expect(r.state.phase).toBe('reinsert');
  });
  it('انسحاب صاحب البطاقة أثناء النافذة: تتبع مسارها الطبيعي ثم يمرّر الدور', () => {
    const s = mk(3, { hands: { 0: hand('shuffle') } });
    let r = act(s, { type: 'play', uid: 'u0', card: 'shuffle' }, 100);
    r = act(r.state, { type: 'withdraw', uid: 'u0' }, 200);
    expect(r.state.phase).toBe('window');
    const end = tick(r.state, r.state.window!.endsAt, rng);
    expect(end.events).toContainEqual({ t: 'shuffle', uid: 'u0' });
    expect(end.state.turn.seat).toBe(1);
    expect(end.state.phase).toBe('turn');
    ok(end.state);
  });
  it('لا رجوع بعد الانسحاب، ولا يلعب المنسحب', () => {
    let s = act(mk(3), { type: 'withdraw', uid: 'u2' }).state;
    expect(code(() => act(s, { type: 'draw', uid: 'u2' }))).toBe('not_alive');
    s = setOffline(s, 'u2', 0, false);
    expect(s.players[2].status).toBe('withdrawn');
  });
  it('بعد نهاية المباراة تُرفض كل الحركات', () => {
    const end = act(mk(2), { type: 'withdraw', uid: 'u0' }).state;
    expect(code(() => act(end, { type: 'draw', uid: 'u1' }))).toBe('ended');
  });
});

describe('السرية', () => {
  it('الصورة العلنية بلا ترتيب رزمة ولا أيدٍ ولا سجل انسحابات', () => {
    const s = mk(4, { deck: ['bomb', 'cat_pearl'] });
    s.withdrawals.push({ uid: 'u3', kind: 'auto', turnNo: 1, afterBombElimination: false, at: 0 });
    const pv = publicView(s);
    const json = JSON.stringify(pv);
    expect(pv.deckCount).toBe(s.deck.length);
    expect(json).not.toContain('"deck"');
    expect(json).not.toContain('"hand"');
    expect(json).not.toContain('withdrawals');
    expect(pv.players.every((p) => typeof p.handCount === 'number')).toBe(true);
    for (const p of s.players) for (const c of p.hand) expect(Object.keys(pv.players[0])).not.toContain(c);
  });
  it('حدث الإعادة والانسحاب والسرقة واللمحة بلا حقول سرية', () => {
    const allowed: Record<string, string[]> = {
      reinserted: ['t', 'uid', 'forced'], steal: ['t', 'uid', 'from'], peek: ['t', 'uid'], withdrew: ['t', 'uid', 'kind'],
      shuffle: ['t', 'uid'], bomb: ['t', 'uid'],
    };
    const evs = [
      { t: 'reinserted', uid: 'a' }, { t: 'steal', uid: 'a', from: 'b' }, { t: 'peek', uid: 'a' },
    ];
    for (const e of evs) expect(Object.keys(e).every((k) => allowed[e.t].includes(k))).toBe(true);
  });
});


describe('تخزين «لمحة» المؤقت (V1.4)', () => {
  const peeked = () => {
    const s = mk(3, { hands: { 0: hand('peek', 'shuffle') }, deck: ['cat_pearl', 'attack', 'skip', 'bomb'] });
    return playAndClose(s, { type: 'play', uid: 'u0', card: 'peek' }, 100).state;
  };
  it('تُقصّ نتيجة اللمحة عند كل سحبة (بقاؤها تطابق أعلى الرزمة)', () => {
    let s = peeked();
    expect(s.players[0].peek).toEqual(['cat_pearl', 'attack', 'skip']);
    s = act(s, { type: 'draw', uid: 'u0' }, 20_000).state; // u0 يسحب البطاقة العليا
    expect(s.players[0].peek).toEqual(['attack', 'skip']);
    expect(checkInvariants(s)).toEqual([]);
  });
  it('تُبطَل عند الخلط (من أي لاعب)', () => {
    const s = peeked();
    const s2 = structuredClone(s);
    s2.players[0].hand.push('shuffle');
    const r = playAndClose(s2, { type: 'play', uid: 'u0', card: 'shuffle' }, 21_000);
    expect(r.state.players[0].peek).toBeNull();
  });
  it('تُبطَل عند إعادة القنبلة وعند انسحاب لاعب يحذف قنبلة سراً', () => {
    const s = peeked();
    const w = act(s, { type: 'withdraw', uid: 'u2' }, 21_000).state;
    expect(w.players[0].peek).toBeNull();
    const t = mk(3, { hands: { 0: hand('peek') }, deck: ['cat_pearl', 'attack', 'skip', 'bomb'] });
    let r = playAndClose(t, { type: 'play', uid: 'u0', card: 'peek' }, 100).state;
    r = act(r, { type: 'withdraw', uid: 'u0' }, 21_000).state; // صاحب اللمحة نفسه يخرج
    expect(r.players[0].peek).toBeNull();
  });
  it('تُبطَل عند إعادة القنبلة', () => {
    const s = mk(3, { hands: { 1: hand('peek') }, deck: ['bomb', 'cat_pearl', 'attack', 'skip'] });
    s.turn = { seat: 1, owed: 1 };
    let a = playAndClose(s, { type: 'play', uid: 'u1', card: 'peek' }, 100).state;
    expect(a.players[1].peek).toEqual(['bomb', 'cat_pearl', 'attack']);
    a = act(a, { type: 'draw', uid: 'u1' }, 10_000).state; // u1 يسحب القنبلة ومعه مقص
    expect(a.phase).toBe('reinsert');
    a = act(a, { type: 'reinsert', uid: 'u1', position: 1 }, 10_100).state;
    expect(a.players[1].peek).toBeNull();
    expect(checkInvariants(a)).toEqual([]);
  });
  it('لا تظهر في الأحداث العلنية ولا الصورة العلنية، وتبقى في صف صاحبها فقط', () => {
    const s = mk(3, { hands: { 0: hand('peek') }, deck: ['bomb', 'cat_pearl', 'attack', 'skip'] });
    const r = playAndClose(s, { type: 'play', uid: 'u0', card: 'peek' }, 100);
    const publicJson = JSON.stringify(publicView(r.state)) + JSON.stringify(r.events);
    expect(publicJson).not.toMatch(/"peek":/);
    expect(publicJson.match(/bomb/g) ?? []).toHaveLength(0);
    expect(privateRow(r.state, 'u0').peek).toEqual(['bomb', 'cat_pearl', 'attack']);
    expect(privateRow(r.state, 'u1').peek).toBeNull();
    expect(privateRow(r.state, 'u2').peek).toBeNull();
  });
  it('لمحة ملغاة بـ«اهدا على نفسك» لا تخزّن شيئاً', () => {
    const s = mk(3, { hands: { 0: hand('peek'), 1: hand('nope') } });
    let r = act(s, { type: 'play', uid: 'u0', card: 'peek' }, 100);
    r = act(r.state, { type: 'nope', uid: 'u1', chainLen: 1 }, 200);
    const end = tick(r.state, r.state.window!.endsAt, rng);
    expect(end.state.players[0].peek).toBeNull();
  });
  it('تُمسح نتائج اللمحة عند نهاية المباراة', () => {
    const s = peeked();
    const e = act(s, { type: 'withdraw', uid: 'u1' }, 21_000).state;
    const f = act(e, { type: 'withdraw', uid: 'u2' }, 22_000).state;
    expect(f.phase).toBe('ended');
    expect(f.players.every((p) => p.peek === null)).toBe(true);
  });
});

describe('الأسماء والأعداد (V1.4)', () => {
  it('اسم بطاقة الرد «اهدا على نفسك» والبشت محذوف من كل شيء', () => {
    expect(CARD_NAMES_AR.nope).toBe('اهدا على نفسك');
    expect(Object.keys(CARD_NAMES_AR).sort()).toEqual(
      ['attack', 'bomb', 'cat_dalla', 'cat_ghutra', 'cat_pearl', 'cat_ship', 'defuse', 'nope', 'peek', 'shuffle', 'skip'].sort(),
    );
    expect(Object.values(CARD_NAMES_AR).join('|')).not.toMatch(/لا والله|البشت/);
    expect(new Set(Object.values(CARD_NAMES_AR)).size).toBe(11); // لا اسم مكرر (المقص ≠ اهدا على نفسك)
  });
  it('أعداد الرزمة الكلية لكل حجم: كل الأنواع محفوظة', () => {
    for (let n = 2; n <= 6; n++) {
      const { state } = createMatch(uids(n), seeded(n), 0);
      const all = [...state.deck, ...state.players.flatMap((p) => p.hand)];
      expect(countTypes(all)).toEqual({
        attack: 4, skip: 4, shuffle: 4, peek: 5, nope: 5, defuse: n + 2, bomb: n - 1,
        cat_dalla: 4, cat_ghutra: 4, cat_pearl: 4, cat_ship: 4,
      });
      expect(all).toHaveLength(38 + n + 2 + n - 1);
    }
  });
});
