/** العملات والمتجر: الرصيد الابتدائي، المكافأة اليومية، المنح عند نهاية المباراة، الشراء والتجهيز، العزل. */
import { beforeEach, describe, expect, it } from 'vitest';
import { dispatch } from '../../functions/_shared/catbomb/api.ts';
import { COINS_COMPLETED, COINS_DAILY, COINS_START, COINS_WIN, SHOP_ITEMS } from '../../functions/_shared/catbomb/constants.ts';
import { CbPlayService } from '../../functions/_shared/catbomb/play.ts';
import { CbRoomService } from '../../functions/_shared/catbomb/rooms.ts';
import { MemoryCbStore } from '../../functions/_shared/catbomb/store.ts';
import { CbWalletService, coinsFor, kuwaitDay } from '../../functions/_shared/catbomb/wallet.ts';
import type { CbError, CbState } from '../../functions/_shared/catbomb/types.ts';
import type { PublicView } from '../../functions/_shared/catbomb/view.ts';
import { seeded } from './helpers.ts';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
let store: MemoryCbStore; let rooms: CbRoomService; let play: CbPlayService; let wallet: CbWalletService;
let clock: number; let ids: number; let rnd: { int(n: number): number };
const DAY = 24 * 3_600_000;

beforeEach(() => {
  store = new MemoryCbStore(); clock = Date.UTC(2026, 11, 31, 6, 0, 0); ids = 0; rnd = seeded(5);
  rooms = new CbRoomService({ store, now: () => clock, randomInt: (n) => rnd.int(n), newId: () => `m${String(++ids).padStart(6, '0')}`, noSweep: true });
  play = new CbPlayService(rooms);
  wallet = new CbWalletService({ store, now: () => clock });
});
const code = async (p: Promise<unknown>) => p.then(() => 'no-error', (e: CbError) => e.code);
const view = (id: string) => store.read<{ view: PublicView }>(`cbViews/${id}`)!.view;

describe('الرصيد الابتدائي والمكافأة اليومية', () => {
  it('اللاعب الجديد 200 مرة واحدة فقط مهما تكررت القراءة', async () => {
    expect((await wallet.get(A)).coins).toBe(COINS_START);
    expect((await wallet.get(A)).coins).toBe(COINS_START);
    expect((await wallet.get(B)).coins).toBe(COINS_START);
  });
  it('المكافأة اليومية 100 مرة في اليوم، وتتجدد عند منتصف الليل بتوقيت الكويت', async () => {
    expect((await wallet.get(A)).dailyReady).toBe(true);
    const r = await wallet.claimDaily(A);
    expect(r.gained).toBe(COINS_DAILY); expect(r.coins).toBe(COINS_START + COINS_DAILY); expect(r.dailyReady).toBe(false);
    expect(await code(wallet.claimDaily(A))).toBe('daily-taken');
    expect((await wallet.get(A)).coins).toBe(300);
    // 06:00 UTC = 09:00 بالكويت؛ 20:59 UTC نفس يوم الكويت، 21:00 UTC بداية اليوم التالي
    clock = Date.UTC(2026, 11, 31, 20, 59, 0);
    expect(kuwaitDay(clock)).toBe('2026-12-31'); expect(await code(wallet.claimDaily(A))).toBe('daily-taken');
    clock = Date.UTC(2026, 11, 31, 21, 0, 0);
    expect(kuwaitDay(clock)).toBe('2027-01-01'); expect((await wallet.get(A)).dailyReady).toBe(true);
    expect((await wallet.claimDaily(A)).coins).toBe(400);
  });
  it('المكافأة اليومية لأول مرة تمنح الرصيد الابتدائي أيضاً بلا تكرار', async () => {
    expect((await wallet.claimDaily(A)).coins).toBe(300);
    expect((await wallet.get(A)).coins).toBe(300);
  });
});

describe('الشراء والتجهيز', () => {
  const give = (uid: string, n: number) => store.run(async (tx) => { tx.set(`cbCoin/${uid}/test:${n}:${Math.random()}`, { amount: n, at: clock }); });
  it('لا شراء بلا رصيد كافٍ، ولا يُخصم شيء', async () => {
    await wallet.get(A);
    expect(await code(wallet.buy(A, 'back_brass'))).toBe('poor');
    expect((await wallet.get(A)).coins).toBe(200); expect((await wallet.get(A)).items).toEqual([]);
  });
  it('الأسعار من الخادم: ظهر 1500، صورة/إطار 1000، لقب 500؛ ولا شراء مكرر', async () => {
    await wallet.get(A); await give(A, 5000);
    for (const [id, price] of [['back_neon', 1500], ['pic_bomb', 1000], ['frame_gold', 1000], ['title_king', 500]] as const) {
      const before = (await wallet.get(A)).coins;
      expect((await wallet.buy(A, id)).coins).toBe(before - price);
    }
    expect(await code(wallet.buy(A, 'title_king'))).toBe('owned');
    expect((await wallet.get(A)).coins).toBe(5200 - 4000);
    expect(SHOP_ITEMS.filter((i) => i.slot === 'back').every((i) => i.price === 1500)).toBe(true);
  });
  it('عنصر مجهول أو نوع غير نص مرفوض', async () => {
    expect(await code(wallet.buy(A, 'back_free'))).toBe('bad-item');
    expect(await code(wallet.buy(A, { price: 0 }))).toBe('bad-item');
    expect(await code(wallet.buy(A, '__proto__'))).toBe('bad-item');
  });
  it('التجهيز لمملوك فقط وفي خانته فقط، والإزالة ترجع للأصل', async () => {
    await wallet.get(A); await give(A, 3000);
    expect(await code(wallet.equip(A, 'back', 'back_neon'))).toBe('not-owned');
    await wallet.buy(A, 'back_neon'); await wallet.buy(A, 'pic_fire');
    expect((await wallet.equip(A, 'back', 'back_neon')).equipped.back).toBe('back_neon');
    expect(await code(wallet.equip(A, 'frame', 'back_neon'))).toBe('bad-item');
    expect(await code(wallet.equip(A, 'hat', 'back_neon'))).toBe('bad-slot');
    const w = await wallet.equip(A, 'pic', 'pic_fire');
    expect(w.equipped).toEqual({ back: 'back_neon', pic: 'pic_fire', frame: null, title: null });
    expect((await wallet.equip(A, 'back', null)).equipped.back).toBeNull();
    expect((await wallet.get(A)).equipped.pic).toBe('pic_fire');
    // لاعب آخر لا يتأثر
    expect((await wallet.get(B)).equipped).toEqual({ back: null, pic: null, frame: null, title: null });
  });
  it('المسارات عبر الواجهة: الهوية من الجلسة، والمبلغ لا يُقبل من العميل', async () => {
    const s = { rooms, play, wallet };
    const call = (uid: string, name: string, data?: object) => dispatch(s, uid, { name, data });
    const w = await call(A, 'wallet');
    expect(w.status).toBe(200); expect((w.body as { data: { coins: number } }).data.coins).toBe(200);
    const poor = await call(A, 'buyItem', { item: 'back_brass', price: 0, uid: B });
    expect(poor.status).toBe(400); expect((poor.body as { code: string }).code).toBe('poor');
    expect((await call(A, 'claimDaily')).status).toBe(200);
    expect((await call(A, 'claimDaily')).status).toBe(400);
    expect((await call(B, 'wallet')).body).toMatchObject({ data: { coins: 200, dailyReady: true } });
  });
});

describe('العملات عند نهاية المباراة', () => {
  it('coinsFor: الفوز 100 فقط، الإكمال 25، المنسحب والملغاة 0، وبلا أهلية 0 للفائز', () => {
    expect(coinsFor({ result: 'win', xp: 20, withdrew: false }, true)).toBe(COINS_WIN);
    expect(coinsFor({ result: 'win', xp: 0, withdrew: false }, false)).toBe(0);
    expect(coinsFor({ result: 'loss', xp: 5, withdrew: false }, true)).toBe(COINS_COMPLETED);
    expect(coinsFor({ result: 'loss', xp: 0, withdrew: true }, true)).toBe(0);
    expect(coinsFor({ result: 'void', xp: 0, withdrew: false }, false)).toBe(0);
  });
  async function soloGame(): Promise<{ code: string; id: string }> {
    const { code: c } = await rooms.createBotRoom(A, 'لاعب');
    await rooms.setReady(A, c, true); clock += 3000;
    const { matchId } = await rooms.startMatch(A, c);
    for (let i = 0; i < 900; i++) {
      clock += 1100; const v = view(matchId);
      if (v.phase === 'ended') return { code: c, id: matchId };
      if (v.phase === 'reinsert' && v.reinsert?.uid === A) await play.act(A, c, { type: 'reinsert', position: 1 });
      else if (v.phase === 'turn' && v.turn?.uid === A) await play.act(A, c, { type: 'draw' });
      else await play.tick(A, c);
    }
    throw new Error('لم تنتهِ');
  }
  it('مباراة ضد البوت: اللاعب يأخذ 100 أو 25 بالأرقام الكاملة، والبوت لا يأخذ، ولا تتكرر', async () => {
    await wallet.get(A);
    const { id } = await soloGame();
    const st = store.read<{ state: CbState }>(`cbMatches/${id}`)!.state;
    const mine = st.result!.outcomes[A];
    const want = coinsFor(mine, st.result!.xpEligible);
    expect(want).toBeGreaterThan(0);
    expect((await wallet.get(A)).coins).toBe(COINS_START + want);
    // XP ضد البوت مخفّض لكن العملات كاملة
    expect([COINS_WIN, COINS_COMPLETED]).toContain(want);
    await play.tick(A, (await rooms.currentRoom(A))!.code).catch(() => {});
    expect((await wallet.get(A)).coins).toBe(COINS_START + want);
    expect([...store.docs.keys()].filter((k) => k.startsWith('cbCoin/') && k.includes('b0b0')).length).toBe(0);
  });
  it('سقف الخبرة اليومي ضد البوت لا يقلّل العملات: مباريات كثيرة كلها تُمنح', async () => {
    await wallet.get(A);
    let total = COINS_START;
    for (let g = 0; g < 4; g++) {
      const { id } = await soloGame();
      const st = store.read<{ state: CbState }>(`cbMatches/${id}`)!.state;
      total += coinsFor(st.result!.outcomes[A], st.result!.xpEligible);
      await rooms.leaveRoom(A, (await rooms.currentRoom(A))!.code);
    }
    expect((await wallet.get(A)).coins).toBe(total);
  });
  it('مظاهر اللاعب تظهر لأعضاء الغرفة فقط عبر roomView', async () => {
    await wallet.get(A);
    await store.run(async (tx) => { tx.set(`cbCoin/${A}/t`, { amount: 5000, at: clock }); });
    await wallet.buy(A, 'frame_gold'); await wallet.buy(A, 'title_king');
    await wallet.equip(A, 'frame', 'frame_gold'); await wallet.equip(A, 'title', 'title_king');
    const { code: c } = await rooms.createRoom(A, 'لاعب', {});
    const rv = await rooms.getRoomView(A, c);
    expect(rv.players.find((p) => p.uid === A)!.cos).toEqual({ pic: null, frame: 'frame_gold', title: 'title_king' });
    expect(JSON.stringify(rv)).not.toContain('coins');
  });
});
