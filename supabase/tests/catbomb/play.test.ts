/**
 * P2-ج: اختبارات خدمة اللعب وموزّع الطلبات (مخزن ذاكرة فقط): الحركات، المهل، الحضور، الخصوصية، التراجع الذرّي.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { dispatch } from '../../functions/_shared/catbomb/api.ts';
import { CbPlayService, parseAction } from '../../functions/_shared/catbomb/play.ts';
import { CbRoomService } from '../../functions/_shared/catbomb/rooms.ts';
import type { CbRoom } from '../../functions/_shared/catbomb/rooms.ts';
import { MemoryCbStore } from '../../functions/_shared/catbomb/store.ts';
import type { CardType, CbError, CbState } from '../../functions/_shared/catbomb/types.ts';
import type { PublicView } from '../../functions/_shared/catbomb/view.ts';
import { seeded } from './helpers.ts';

let store: MemoryCbStore;
let rooms: CbRoomService;
let play: CbPlayService;
let clock: number;
let ids: number;
let rnd: { int(n: number): number };

beforeEach(() => {
  store = new MemoryCbStore();
  clock = 5_000_000; ids = 0; rnd = seeded(2026);
  rooms = new CbRoomService({ store, now: () => clock, randomInt: (n) => rnd.int(n), newId: () => `match-${String(++ids).padStart(6, '0')}` });
  play = new CbPlayService(rooms);
});

const U = (i: number) => `user-${i}`;
const err = async (p: Promise<unknown>): Promise<string> => p.then(() => 'no-error', (e: CbError) => e.code);
const room = (c: string) => store.read<CbRoom>(`cbRooms/${c}`)!;
const mdoc = (id: string) => store.read<{ code: string; state: CbState; createdAt: number }>(`cbMatches/${id}`)!;
const view = (id: string) => store.read<{ code: string; view: PublicView }>(`cbViews/${id}`)!.view;
const hand = (id: string, u: string) => store.read<{ hand: CardType[]; peek: CardType[] | null }>(`cbPrivate/${id}/${u}`)!;
const snapshot = () => JSON.stringify([...store.docs].sort(([a], [b]) => (a < b ? -1 : 1)));

async function started(n: number): Promise<{ code: string; id: string }> {
  const { code } = await rooms.createRoom(U(1), 'لاعب 1');
  for (let i = 2; i <= n; i++) await rooms.joinRoom(U(i), `لاعب ${i}`, code);
  for (let i = 1; i <= n; i++) await rooms.setReady(U(i), code, true);
  clock += 3000;
  const { matchId } = await rooms.startMatch(U(1), code);
  return { code, id: matchId };
}
const activeUid = (id: string): string => view(id).turn!.uid;
const other = (id: string, notUid: string): string => view(id).players.find((p) => p.uid !== notUid && p.status === 'alive')!.uid;
/** يعدّل الحالة السرّية للاختبار (ويُحدّث الصفوف المشتقة بمعاملة واحدة). */
async function edit(id: string, fn: (s: CbState) => void): Promise<void> {
  await store.run(async (tx) => {
    const m = await tx.get<{ code: string; state: CbState; createdAt: number }>(`cbMatches/${id}`);
    fn(m!.state);
    tx.set(`cbMatches/${id}`, m!);
    for (const p of m!.state.players) tx.set(`cbPrivate/${id}/${p.uid}`, { hand: [...p.hand], peek: p.peek });
  });
}

describe('parseAction: صيغة الحركة', () => {
  it('الهوية من المعامل لا من الجسم', () => {
    expect(parseAction('me', { type: 'draw', uid: 'someone-else' })).toEqual({ type: 'draw', uid: 'me' });
    expect(parseAction('me', { type: 'play', card: 'attack', uid: 'x' })).toEqual({ type: 'play', uid: 'me', card: 'attack' });
    expect(parseAction('me', { type: 'pair', cat: 'cat_ship', target: 't' })).toEqual({ type: 'pair', uid: 'me', cat: 'cat_ship', target: 't' });
    expect(parseAction('me', { type: 'nope', chainLen: 2 })).toEqual({ type: 'nope', uid: 'me', chainLen: 2 });
    expect(parseAction('me', { type: 'reinsert', position: 3 })).toEqual({ type: 'reinsert', uid: 'me', position: 3 });
    expect(parseAction('me', { type: 'withdraw' })).toEqual({ type: 'withdraw', uid: 'me' });
  });
  it('يرفض كل صيغة غير صحيحة', () => {
    const bads: unknown[] = [
      null, undefined, 5, 'draw', [], {}, { type: 'x' }, { type: 'play' }, { type: 'play', card: 'nope' }, { type: 'play', card: 'bomb' },
      { type: 'play', card: 'defuse' }, { type: 'pair', cat: 'cat_ship' }, { type: 'pair', cat: 'attack', target: 't' },
      { type: 'pair', cat: 'cat_ship', target: '' }, { type: 'pair', cat: 'cat_ship', target: 5 }, { type: 'nope' },
      { type: 'nope', chainLen: 0 }, { type: 'nope', chainLen: 1.5 }, { type: 'nope', chainLen: '1' }, { type: 'reinsert' },
      { type: 'reinsert', position: 0 }, { type: 'reinsert', position: -1 }, { type: 'reinsert', position: 2.5 },
      { type: 'reinsert', position: 1e9 }, { type: '__proto__' },
    ];
    for (const b of bads) expect(() => parseAction('me', b), JSON.stringify(b)).toThrow();
  });
});

describe('الحركة: التحقق والتراجع الذرّي', () => {
  it('غير العضو والغرفة غير الجارية وغير ذي الدور', async () => {
    const { code, id } = await started(3);
    expect(await err(play.act('stranger', code, { type: 'draw' }))).toBe('not-member');
    const wait = (await rooms.createRoom('solo', 'س')).code;
    expect(await err(play.act('solo', wait, { type: 'draw' }))).toBe('bad-state');
    expect(await err(play.act(U(1), 'ZZZZZ', { type: 'draw' }))).toBe('bad-code');
    const notActive = other(id, activeUid(id));
    expect(await err(play.act(notActive, code, { type: 'draw' }))).toBe('not_your_turn');
  });
  it('الخطأ لا يترك أثراً: لا تغيير في أي مستند', async () => {
    const { code, id } = await started(3);
    const before = snapshot();
    const notActive = other(id, activeUid(id));
    for (const a of [{ type: 'draw' }, { type: 'play', card: 'attack' }, { type: 'nope', chainLen: 1 }, { type: 'reinsert', position: 1 }]) {
      expect(await err(play.act(notActive, code, a))).not.toBe('no-error');
    }
    expect(snapshot()).toBe(before);
  });
  it('uid في الجسم لا ينتحل لاعباً آخر', async () => {
    const { code, id } = await started(3);
    const active = activeUid(id);
    const notActive = other(id, active);
    // المتصل غير ذي الدور يرسل حركة باسم ذي الدور: تُنفَّذ باسم المتصل فتُرفض
    expect(await err(play.act(notActive, code, { type: 'draw', uid: active }))).toBe('not_your_turn');
  });
});

describe('السحب والصور', () => {
  it('سحب صاحب الدور يحدّث الحالة والصورة العلنية ويده فقط', async () => {
    const { code, id } = await started(3);
    const active = activeUid(id);
    const v0 = view(id);
    const before = Object.fromEntries(v0.players.map((p) => [p.uid, hand(id, p.uid).hand.length]));
    const r = await play.act(active, code, { type: 'draw' });
    expect(r.changed).toBe(true);
    const v1 = view(id);
    expect(v1.deckCount).toBe(v0.deckCount - 1);
    for (const p of v1.players) {
      expect(hand(id, p.uid).hand).toEqual(mdoc(id).state.players.find((x) => x.uid === p.uid)!.hand);
      if (p.uid !== active) expect(hand(id, p.uid).hand.length).toBe(before[p.uid]);
    }
  });
  it('الصورة العلنية لا تحمل رزمة ولا أيدياً ولا لمحة', async () => {
    const { code, id } = await started(4);
    await play.act(activeUid(id), code, { type: 'draw' });
    const json = JSON.stringify(store.read(`cbViews/${id}`));
    for (const k of ['"deck"', '"hand"', '"peek"', '"withdrawals"']) expect(json).not.toContain(k);
  });
  it('كل لاعب يرى يده فقط، والمتفرج المُقصى بلا يد', async () => {
    const { code, id } = await started(3);
    for (const p of view(id).players) {
      const rv = await rooms.getRoomView(p.uid, code);
      expect(rv.me!.hand).toEqual(hand(id, p.uid).hand);
    }
    // يجعل أحد اللاعبين مُقصى
    const victim = other(id, activeUid(id));
    await edit(id, (s) => { const p = s.players.find((x) => x.uid === victim)!; p.status = 'bomb'; p.hand = []; p.exitIndex = 1; s.exits.push(victim); });
    await store.run(async (tx) => { tx.set(`cbViews/${id}`, { code, view: { ...view(id), players: view(id).players.map((p) => (p.uid === victim ? { ...p, status: 'bomb', handCount: 0, exitIndex: 1 } : p)) } }); });
    const rv = await rooms.getRoomView(victim, code);
    expect(rv.role).toBe('spectator');
    expect(rv.me).toBeNull();
    expect(await err(play.act(victim, code, { type: 'draw' }))).toBe('not_alive');
  });
});

describe('نافذة الرد والمهل', () => {
  it('لعب بطاقة تفتح نافذة، والرد بسلسلة قديمة يُرفض، والنافذة تُغلق بعد 4 ث بـ tick', async () => {
    const { code, id } = await started(3);
    const active = activeUid(id);
    const rival = other(id, active);
    await edit(id, (s) => {
      s.players.find((p) => p.uid === active)!.hand.push('skip');
      s.players.find((p) => p.uid === rival)!.hand.push('nope');
    });
    await play.act(active, code, { type: 'play', card: 'skip' });
    expect(view(id).phase).toBe('window');
    expect(await err(play.act(rival, code, { type: 'nope', chainLen: 2 }))).toBe('stale_chain');
    expect(await err(play.act(active, code, { type: 'nope', chainLen: 1 }))).toBe('own_card'); // لا رد على بطاقتك
    // قبل الموعد: لا تغيير ولا كتابة
    const before = snapshot();
    const early = await play.tick(rival, code);
    expect(early.changed).toBe(false);
    expect(snapshot()).toBe(before);
    clock += 4_100;
    const late = await play.tick(rival, code);
    expect(late.changed).toBe(true);
    expect(late.events.some((e) => e.t === 'window_closed')).toBe(true);
    expect(view(id).phase).toBe('turn');
    expect(activeUid(id)).not.toBe(active); // «فوّتها» نُفّذت
  });
  it('انتهاء مهلة الدور: tick من لاعب آخر يسحب عن صاحب الدور ويسجّل مهلة', async () => {
    const { code, id } = await started(3);
    const active = activeUid(id);
    const watcher = other(id, active);
    const all = [U(1), U(2), U(3)]; // الجميع ينبضون، فلا انقطاع صامت يغيّر الحالة
    for (const t of [12_000, 12_000]) { clock += t; for (const u of all) await play.heartbeat(u, code); }
    expect((await play.tick(watcher, code)).changed).toBe(false);
    clock += 1_500;
    const r = await play.tick(watcher, code);
    expect(r.changed).toBe(true);
    expect(r.events.some((e) => e.t === 'timeout' && e.uid === active)).toBe(true);
    expect(mdoc(id).state.players.find((p) => p.uid === active)!.timeouts).toBeGreaterThan(0);
  });
  it('الحركة المتأخرة بعد نفاد المهلة تُرفض ولا تُكتب، والمهلة تُحسم عند أول tick بنفس النتيجة', async () => {
    const { code, id } = await started(3);
    const active = activeUid(id);
    const before = snapshot();
    clock += 26_000;
    // المحرك يحسم المهلة أولاً فيصير الدور لغيره، فحركته المتأخرة ليست دوره؛ الاستثناء يلغي المعاملة كلها
    expect(await err(play.act(active, code, { type: 'draw' }))).toBe('not_your_turn');
    expect(snapshot()).toBe(before);
    const r = await play.tick(other(id, active), code);
    expect(r.changed).toBe(true);
    expect(mdoc(id).state.players.find((p) => p.uid === active)!.timeouts).toBe(1);
    expect(activeUid(id)).not.toBe(active);
  });
});

describe('الانسحاب والنهاية والإعادة', () => {
  it('انسحاب لاعب في مباراة ثلاثية تستمر، وفي ثنائية تنتهي وتنتقل الغرفة إلى الإعادة', async () => {
    const t = await started(3);
    const quitter = other(t.id, activeUid(t.id));
    const r = await play.act(quitter, t.code, { type: 'withdraw' });
    expect(r.ended).toBe(false);
    expect(view(t.id).players.find((p) => p.uid === quitter)!.status).toBe('withdrawn');
    expect(room(t.code).status).toBe('playing');

    const d = await started2(2);
    const second = other(d.id, activeUid(d.id));
    const end = await play.act(second, d.code, { type: 'withdraw' });
    expect(end.ended).toBe(true);
    expect(room(d.code).status).toBe('finished');
    expect(view(d.id).phase).toBe('ended');
    expect(view(d.id).result?.status).toBe('won');
    expect(store.read(`cbMatchEnds/${d.id}`)).toEqual({ endedAt: clock });
    expect(await err(play.act(U(10), d.code, { type: 'draw' }))).toBe('bad-state');
  });
  it('مباراة كاملة بالسحب فقط عبر الخدمة تنتهي بفائز واحد ثم تبدأ الإعادة بمباراة جديدة', async () => {
    const t = await started(4);
    for (let step = 0; step < 4000 && room(t.code).status === 'playing'; step++) {
      const v = view(t.id);
      if (v.phase === 'reinsert') { await play.act(v.reinsert!.uid, t.code, { type: 'reinsert', position: 1 }); continue; }
      if (v.phase === 'window') { clock += 4_100; await play.tick(U(1), t.code); continue; }
      await play.act(activeUid(t.id), t.code, { type: 'draw' });
    }
    expect(room(t.code).status).toBe('finished');
    const v = view(t.id);
    expect(v.phase).toBe('ended');
    expect(v.result?.status).toBe('won');
    expect(v.players.filter((p) => p.status === 'alive')).toHaveLength(1);
    expect(store.read<{ endedAt: number }>(`cbMatchEnds/${t.id}`)!.endedAt).toBeGreaterThan(0);
    // الإعادة: كل من بقي في الغرفة يطلبها
    for (const p of room(t.code).playerUids) await rooms.requestRematch(p, t.code);
    expect(room(t.code).status).toBe('playing');
    expect(room(t.code).matchNo).toBe(2);
  });
});

describe('الحضور بالنبضة (كل 6 ث)', () => {
  const off = (id: string, u: string) => view(id).players.find((p) => p.uid === u)!.offline;
  const beat = async (code: string, ...us: string[]) => { for (const u of us) await play.heartbeat(u, code); };

  it('الصامت يُعدّ منقطعاً بعد فوات نبضتين (12 ث)، وتعيده نبضته', async () => {
    const { code, id } = await started(3);
    const [a, b, c] = [U(1), U(2), U(3)];
    clock += 6_000; await beat(code, a, b);
    clock += 6_000; await beat(code, a, b);
    await play.tick(a, code); // 12 ث بالضبط: لم يتجاوز الحد بعد
    expect(off(id, c)).toBe(false);
    clock += 1_000; await beat(code, a);
    expect(off(id, c)).toBe(true);
    expect(off(id, b)).toBe(false); // b نبض قبل 1 ث فقط
    expect(off(id, a)).toBe(false);
    await beat(code, c);
    expect(off(id, c)).toBe(false);
  });
  it('نبضة حديثة بلا تغيير لا تكتب شيئاً', async () => {
    const { code } = await started(3);
    clock += 6_000; await beat(code, U(1));
    const before = snapshot();
    clock += 500;
    expect((await play.heartbeat(U(1), code)).changed).toBe(false);
    expect(snapshot()).toBe(before);
  });
  it('الحركة تُعدّ حضوراً: صاحب الدور الذي يلعب لا يُعدّ صامتاً', async () => {
    const { code, id } = await started(3);
    const active = activeUid(id);
    clock += 11_000;
    await play.act(active, code, { type: 'draw' });
    expect(mdoc(id).state.seen![active]).toBe(clock);
  });
  it('منقطع صامت وهو صاحب الدور: مهلته 10 ث من اكتشاف انقطاعه لا 25 ث', async () => {
    const { code, id } = await started(3);
    const [a, b, c] = [U(1), U(2), U(3)];
    await edit(id, (s) => {
      s.turn = { seat: s.players.find((p) => p.uid === c)!.seat, owed: 1 };
      s.clock = { remainingMs: 25_000, runningSince: clock, floorUsed: false };
    });
    const t0 = clock;
    clock = t0 + 6_000; await beat(code, a, b);
    clock = t0 + 12_000; await beat(code, a, b);
    clock = t0 + 13_000; await beat(code, a, b); // يُكتشف انقطاع c هنا
    expect(off(id, c)).toBe(true);
    clock = t0 + 18_000; await beat(code, a, b);
    clock = t0 + 22_900;
    expect((await play.tick(a, code)).events.some((e) => e.t === 'timeout')).toBe(false);
    clock = t0 + 23_100; // 13 + 10
    const r = await play.tick(a, code);
    expect(r.events.some((e) => e.t === 'timeout' && e.uid === c)).toBe(true);
  });
  it('عودة اللاعب بنبضة قبل انتهاء مهلته تلغيها', async () => {
    const { code, id } = await started(3);
    const [a, b, c] = [U(1), U(2), U(3)];
    await edit(id, (s) => {
      s.turn = { seat: s.players.find((p) => p.uid === c)!.seat, owed: 1 };
      s.clock = { remainingMs: 25_000, runningSince: clock, floorUsed: false };
    });
    const t0 = clock;
    for (const t of [6_000, 12_000, 13_000]) { clock = t0 + t; await beat(code, a, b); }
    clock = t0 + 20_000; await beat(code, a, b, c); // c يعود قبل 23 ث
    expect(off(id, c)).toBe(false);
    clock = t0 + 24_000; await beat(code, a, b, c);
    expect((await play.tick(a, code)).events.some((e) => e.t === 'timeout')).toBe(false);
  });
  it('انقطاع الجميع أكثر من 72 ث (12 + 60) ثم عودة أحدهم: المباراة تُلغى بلا خبرة', async () => {
    const { code, id } = await started(3);
    clock += 100_000;
    const r = await play.heartbeat(U(1), code);
    expect(r.ended).toBe(true);
    expect(view(id).result).toMatchObject({ status: 'void', voidReason: 'all_offline' });
    expect(room(code).status).toBe('finished');
    expect([...store.docs.keys()].filter((k) => k.startsWith('cbXp/'))).toEqual([]);
  });
  it('انقطاع الجميع أقل من ذلك ثم عودة أحدهم: تستمر المباراة ويبقى الغائبون منقطعين', async () => {
    const { code, id } = await started(3);
    clock += 40_000;
    const r = await play.heartbeat(U(1), code);
    expect(r.ended).toBe(false);
    expect(off(id, U(1))).toBe(false);
    expect(off(id, U(2))).toBe(true);
    expect(off(id, U(3))).toBe(true);
  });
  it('disconnect المعلن يبدأ العدّ فوراً، ولا يؤثر على غير صاحبه', async () => {
    const { code, id } = await started(3);
    await play.disconnect(U(1), code);
    expect(off(id, U(1))).toBe(true);
    expect(off(id, U(2))).toBe(false);
    await play.heartbeat(U(1), code);
    expect(off(id, U(1))).toBe(false);
  });
  it('الصورة العلنية لا تكشف آخر ظهور', async () => {
    const { code, id } = await started(3);
    clock += 6_000; await play.heartbeat(U(1), code);
    expect(JSON.stringify(store.read(`cbViews/${id}`))).not.toContain('seen');
  });
});

describe('سجل الخبرة (XP)', () => {
  const xpRows = (id: string) => [...store.docs].filter(([k]) => k.startsWith(`cbXp/${id}/`)).map(([k, v]) => [k.split('/')[2], v] as [string, { xp: number; result: string; withdrew: boolean; matchNo: number; code: string }]);
  it('مباراة كاملة: صف لكل لاعب بخبرته (الفائز 20، من أكمل 5) ويطابق نتيجة المحرك', async () => {
    const t = await started(4);
    for (let step = 0; step < 4000 && room(t.code).status === 'playing'; step++) {
      const v = view(t.id);
      if (v.phase === 'reinsert') { await play.act(v.reinsert!.uid, t.code, { type: 'reinsert', position: 1 }); continue; }
      if (v.phase === 'window') { clock += 4_100; await play.tick(U(1), t.code); continue; }
      await play.act(activeUid(t.id), t.code, { type: 'draw' });
    }
    const res = view(t.id).result!;
    const rows = xpRows(t.id);
    expect(rows).toHaveLength(4);
    for (const [uid, row] of rows) {
      expect(row.xp).toBe(res.outcomes[uid].xp);
      expect(row.result).toBe(res.outcomes[uid].result);
      expect(row).toMatchObject({ matchNo: 1, code: t.code });
    }
    expect(rows.find(([u]) => u === res.winner)![1].xp).toBe(20);
    expect(rows.filter(([u]) => u !== res.winner).every(([, r]) => r.xp === 5 && !r.withdrew)).toBe(true);
  });
  it('الجميع انسحبوا بلا قنبلة: صفوف بخبرة 0 للجميع (لا خبرة للفائز)', async () => {
    const d = await started2(2);
    const second = other(d.id, activeUid(d.id));
    await play.act(second, d.code, { type: 'withdraw' });
    const rows = xpRows(d.id);
    expect(rows).toHaveLength(2);
    expect(rows.every(([, r]) => r.xp === 0)).toBe(true);
    expect(rows.find(([, r]) => r.result === 'loss')![1].withdrew).toBe(true);
  });
  it('الملغاة بلا صفوف، والإعادة تكتب صفوفاً بمباراة جديدة دون مضاعفة القديمة', async () => {
    const d = await started2(2);
    await play.act(other(d.id, activeUid(d.id)), d.code, { type: 'withdraw' });
    const first = xpRows(d.id).length;
    for (const p of room(d.code).playerUids) await rooms.requestRematch(p, d.code);
    const id2 = room(d.code).matchId!;
    expect(id2).not.toBe(d.id);
    await play.act(other(id2, activeUid(id2)), d.code, { type: 'withdraw' });
    expect(xpRows(d.id)).toHaveLength(first);
    expect(xpRows(id2)).toHaveLength(2);
    expect(xpRows(id2)[0][1].matchNo).toBe(2);
  });
});

describe('الموزّع (dispatch)', () => {
  const svc = () => ({ rooms, play });
  it('طلب مجهول أو جسم غير صالح يعيد 400', async () => {
    for (const body of [null, {}, { name: 5 }, { name: 'nope' }, { name: '__proto__' }, { name: 'constructor' }, { name: 'act', data: [] }, { name: 'act', data: 'x' }]) {
      expect((await dispatch(svc(), U(1), body)).status, JSON.stringify(body)).toBe(400);
    }
  });
  it('أخطاء القواعد تعود 400 مع رمزها، وبيانات الخطأ تُنقل', async () => {
    const a = await dispatch(svc(), U(1), { name: 'createRoom', data: { name: 'سالم' } });
    expect(a.status).toBe(200);
    const code = (a.body as { data: { code: string } }).data.code;
    const dup = await dispatch(svc(), U(1), { name: 'createRoom', data: { name: 'سالم' } });
    expect(dup.status).toBe(400);
    expect(dup.body).toMatchObject({ code: 'in-other-room', data: { code } });
    expect(await dispatch(svc(), U(2), { name: 'joinRoom', data: { name: 'x'.repeat(30), code } })).toMatchObject({ status: 400, body: { code: 'bad-name' } });
  });
  it('خطأ غير متوقع يعود 500 بلا تسريب تفاصيل', async () => {
    const boom = { rooms: { currentRoom: () => Promise.reject(new Error('سري: كلمة مرور القاعدة')) }, play } as never;
    const r = await dispatch(boom, U(1), { name: 'currentRoom' });
    expect(r).toEqual({ status: 500, body: { message: 'خطأ في الخادم' } });
  });
  it('مسار كامل عبر الموزّع: إنشاء، انضمام، جاهزية، بدء، سحب، عرض الغرفة', async () => {
    const call = async (u: string, name: string, data: object = {}) => (await dispatch(svc(), u, { name, data }));
    const code = ((await call(U(1), 'createRoom', { name: 'أ' })).body as { data: { code: string } }).data.code;
    expect((await call(U(2), 'joinRoom', { name: 'ب', code })).status).toBe(200);
    expect(((await call(U(1), 'currentRoom')).body as { data: { code: string } }).data.code).toBe(code);
    await call(U(1), 'setReady', { code, ready: true });
    await call(U(2), 'setReady', { code, ready: true });
    clock += 3000;
    expect((await call(U(1), 'startMatch', { code })).status).toBe(200);
    const rv = (await call(U(1), 'roomView', { code })).body as { data: { match: PublicView; me: { hand: CardType[] } } };
    const active = rv.data.match.turn!.uid;
    expect((await call(active, 'act', { code, action: { type: 'draw' } })).status).toBe(200);
    expect(((await call(U(1), 'currentRoom')).body as { data: { code: string } }).data.code).toBe(code);
    await call(U(2), 'leaveRoom', { code }).then((r) => expect(r.status).toBe(400)); // لاعب حي لا يغادر مباراة جارية
  });
  it('currentRoom: null بلا غرفة، ولا يحيي مهجورة', async () => {
    const call = async (u: string) => ((await dispatch(svc(), u, { name: 'currentRoom' })).body as { data: { code: string | null } }).data.code;
    expect(await call(U(1))).toBeNull();
    const { code } = await rooms.createRoom(U(1), 'أ');
    expect(await call(U(1))).toBe(code);
    clock += 31 * 60_000;
    expect(await call(U(1))).toBeNull();
    expect(room(code).status).toBe('waiting'); // قراءة فقط: لم تُغلق
  });
});

/** غرفة جديدة (لاعبون U(10)..) داخل الاختبار نفسه حين نحتاج أكثر من مباراة. */
async function started2(n: number): Promise<{ code: string; id: string }> {
  const { code } = await rooms.createRoom(U(10), 'م 10');
  for (let i = 1; i < n; i++) await rooms.joinRoom(U(10 + i), `م ${10 + i}`, code);
  for (let i = 0; i < n; i++) await rooms.setReady(U(10 + i), code, true);
  clock += 3000;
  const { matchId } = await rooms.startMatch(U(10), code);
  return { code, id: matchId };
}
