/** منطق الواجهة الصافي على حالات حقيقية من المحرك وخدمة الغرف (لا كائنات مصطنعة). */
import { beforeEach, describe, expect, it } from 'vitest';
import { CbPlayService } from '../../functions/_shared/catbomb/play.ts';
import { CbRoomService } from '../../functions/_shared/catbomb/rooms.ts';
import type { RoomView } from '../../functions/_shared/catbomb/rooms.ts';
import { MemoryCbStore } from '../../functions/_shared/catbomb/store.ts';
import type { CardType, CbState } from '../../functions/_shared/catbomb/types.ts';
import {
  canDraw, canNope, feedFrom, groupHand, lastWindowOwner, meIn, nextDue, pairTargets, reinsertMine, windowCancelled,
} from '../../../web/src/catbomb/logic.ts';
import { seeded } from './helpers.ts';

let store: MemoryCbStore; let rooms: CbRoomService; let play: CbPlayService; let clock: number; let n: number;
const U = (i: number) => `user-${i}`;
beforeEach(() => {
  store = new MemoryCbStore(); clock = 7_000_000; n = 0;
  const r = seeded(7);
  rooms = new CbRoomService({ store, now: () => clock, randomInt: (k) => r.int(k), newId: () => `m${++n}` });
  play = new CbPlayService(rooms);
});
async function start(count: number) {
  const { code } = await rooms.createRoom(U(1), 'أ');
  for (let i = 2; i <= count; i++) await rooms.joinRoom(U(i), `ل${i}`, code);
  for (let i = 1; i <= count; i++) await rooms.setReady(U(i), code, true);
  clock += 3000;
  const { matchId } = await rooms.startMatch(U(1), code);
  return { code, id: matchId };
}
const edit = async (id: string, fn: (s: CbState) => void) => store.run(async (tx) => {
  const m = await tx.get<{ state: CbState }>(`cbMatches/${id}`); fn(m!.state); tx.set(`cbMatches/${id}`, m!);
  for (const p of m!.state.players) tx.set(`cbPrivate/${id}/${p.uid}`, { hand: [...p.hand], peek: p.peek });
});
const viewOf = (u: string, code: string): Promise<RoomView> => rooms.getRoomView(u, code);

describe('منطق واجهة قنبلة القط على حالات المحرك الحقيقي', () => {
  it('groupHand يجمع المتطابق بترتيب ثابت (التفكيك أولاً ثم الأفعال ثم القطط)', () => {
    const g = groupHand(['cat_ship', 'attack', 'cat_ship', 'defuse', 'nope', 'nope', 'peek'] as CardType[]);
    expect(g).toEqual([
      { card: 'defuse', count: 1 }, { card: 'nope', count: 2 }, { card: 'attack', count: 1 }, { card: 'peek', count: 1 }, { card: 'cat_ship', count: 2 },
    ]);
  });
  it('الدور والسحب: لصاحب الدور وحده، ولا لمن خرج', async () => {
    const { code } = await start(3);
    const v = await viewOf(U(1), code);
    const active = v.match!.turn!.uid;
    for (const u of [U(1), U(2), U(3)]) {
      const rv = await viewOf(u, code);
      expect(canDraw(rv, u)).toBe(u === active);
      expect(meIn(rv, u).alive).toBe(true);
    }
  });
  it('نافذة الرد: من يستطيع الرد، ولا رد على بطاقتك، والسلسلة والإلغاء', async () => {
    const { code, id } = await start(3);
    const active = (await viewOf(U(1), code)).match!.turn!.uid;
    const [b, c] = [U(1), U(2), U(3)].filter((u) => u !== active);
    await edit(id, (s) => {
      s.players.find((p) => p.uid === active)!.hand.push('skip', 'nope');
      s.players.find((p) => p.uid === b)!.hand.push('nope');
      const pc = s.players.find((p) => p.uid === c)!; pc.hand = pc.hand.filter((x) => x !== 'nope'); // c لا يملك رداً (التوزيع عشوائي)
    });
    await play.act(active, code, { type: 'play', card: 'skip' });
    let vb = await viewOf(b, code); const va = await viewOf(active, code); const vc = await viewOf(c, code);
    const w = vb.match!.window!;
    expect(lastWindowOwner(w)).toBe(active);
    expect(canNope(vb, b)).toBe(true);     // لديه «اهدا على نفسك» ولا يملك البطاقة
    expect(canNope(va, active)).toBe(false); // لا يردّ على بطاقته
    expect(canNope(vc, c)).toBe(false);    // لا يملك البطاقة
    expect(windowCancelled(w)).toBe(false);
    await play.act(b, code, { type: 'nope', chainLen: 1 });
    vb = await viewOf(b, code);
    expect(windowCancelled(vb.match!.window!)).toBe(true);
    expect(canNope(vb, b)).toBe(false);    // آخر صاحب هو b نفسه
    expect(canNope(await viewOf(active, code), active)).toBe(true); // لصاحب الأصل الرد على الرد
    expect(nextDue(vb)).toBe(vb.match!.window!.endsAt);
  });
  it('أهداف الزوج: الأحياء ذوو اليد غير الفارغة غيري', async () => {
    const { code, id } = await start(4);
    const rv = await viewOf(U(1), code);
    expect(pairTargets(rv, U(1)).sort()).toEqual([U(2), U(3), U(4)]);
    await edit(id, (s) => { s.players.find((p) => p.uid === U(2))!.hand = []; s.players.find((p) => p.uid === U(3))!.status = 'bomb'; });
    await store.run(async (tx) => { // تحديث الصورة العلنية كما تفعل الخدمة عند أول حركة
      const m = await tx.get<{ state: CbState }>(`cbMatches/${id}`);
      const { publicView } = await import('../../functions/_shared/catbomb/view.ts');
      tx.set(`cbViews/${id}`, { code, view: publicView(m!.state) });
    });
    expect(pairTargets(await viewOf(U(1), code), U(1))).toEqual([U(4)]);
  });
  it('إعادة القنبلة: تظهر لصاحبها وحده، والموعد التالي هو مهلة الإعادة', async () => {
    const { code, id } = await start(3);
    const active = (await viewOf(U(1), code)).match!.turn!.uid;
    await edit(id, (s) => { s.deck.unshift('bomb'); });
    await play.act(active, code, { type: 'draw' });
    const rv = await viewOf(active, code);
    expect(rv.match!.phase).toBe('reinsert');
    expect(reinsertMine(rv, active)).toBe(true);
    for (const u of [U(1), U(2), U(3)].filter((x) => x !== active)) expect(reinsertMine(await viewOf(u, code), u)).toBe(false);
    expect(nextDue(rv)).toBe(rv.match!.reinsert!.endsAt);
  });
  it('feedFrom يصف ما جرى من فرق الصورتين فقط، ولا يكشف شيئاً سرياً', async () => {
    const { code, id } = await start(3);
    const name = (u: string) => u;
    const v0 = (await viewOf(U(1), code)).match!;
    const active = v0.turn!.uid;
    await edit(id, (s) => { s.players.find((p) => p.uid === active)!.hand.push('skip'); });
    await play.act(active, code, { type: 'play', card: 'skip' });
    const v1 = (await viewOf(U(1), code)).match!;
    expect(feedFrom(v0, v1, name)).toEqual([`${active} لعب «عدّيها»`]);
    clock += 4_100;
    await play.tick(active, code);
    const v2 = (await viewOf(U(1), code)).match!;
    const lines = feedFrom(v1, v2, name);
    expect(lines[0]).toBe('مرّت «عدّيها»');
    expect(lines.some((l) => l.startsWith('الدور على '))).toBe(true);
    // سحب عادي
    const next = v2.turn!.uid;
    const before = v2;
    await play.act(next, code, { type: 'draw' });
    const after = (await viewOf(U(1), code)).match!;
    expect(feedFrom(before, after, name).some((l) => l === `${next} سحب`)).toBe(true);
    // مباراة مختلفة أو رقم أقدم: لا شيء
    expect(feedFrom(null, after, name)).toEqual([]);
    expect(feedFrom({ ...before, n: 99 }, after, name)).toEqual([]);
    expect(JSON.stringify(feedFrom(v0, after, name))).not.toMatch(/bomb|قنبلة سُحبت|deck/);
  });
});
