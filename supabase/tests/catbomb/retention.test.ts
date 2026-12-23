/**
 * P2-ب (تعديل): الاحتفاظ 7 أيام، التنظيف الكسول، وخروج اللاعب من غرفة مهجورة إلى غرفة جديدة (مخزن ذاكرة).
 * نفس السيناريو يُشغَّل على Postgres في supabase/tests/cbdb، وتُقارَن الملاحظات المتوقعة نفسها.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { CbRoomService } from '../../functions/_shared/catbomb/rooms.ts';
import type { CbRoom } from '../../functions/_shared/catbomb/rooms.ts';
import { MemoryCbStore } from '../../functions/_shared/catbomb/store.ts';
import type { CbError } from '../../functions/_shared/catbomb/types.ts';
import { seeded } from './helpers.ts';
import { retentionScenario } from './retentionScenario.ts';
import { EXPECTED_RETENTION } from './retentionExpected.ts';

let store: MemoryCbStore;
let svc: CbRoomService;
const clock = { t: 0 };
let ids = 0;
let n = 0;
const uid = () => `u-${++n}`;
const err = async (p: Promise<unknown>): Promise<string> => p.then(() => 'no-error', (e: CbError) => e.code);
const room = (c: string) => store.read<CbRoom>(`cbRooms/${c}`);
const HALF = 31 * 60_000;

beforeEach(() => {
  store = new MemoryCbStore();
  clock.t = 10_000_000; ids = 0; n = 0;
  const rng = seeded(5);
  svc = new CbRoomService({ store, now: () => clock.t, randomInt: (k) => rng.int(k), newId: () => `m${++ids}` });
});

describe('الاحتفاظ 7 أيام والتنظيف الكسول', () => {
  it('السيناريو الكامل يعطي الملاحظات المتوقعة (الجارية لا تُحذف، والحدّ بالمللي ثانية)', async () => {
    const obs = await retentionScenario({ svc, store, clock, uid });
    expect(obs).toEqual(EXPECTED_RETENTION);
  }, 60_000);

  it('إغلاق الغرفة يسجّل closedAt، وغرفة غير مغلقة closedAt فيها null', async () => {
    const a = uid(); const b = uid();
    const { code } = await svc.createRoom(a, 'أ');
    expect(room(code)!.closedAt).toBeNull();
    await svc.joinRoom(b, 'ب', code);
    await svc.leaveRoom(a, code);
    expect(room(code)!.closedAt).toBeNull();
    clock.t += 1234;
    await svc.leaveRoom(b, code);
    expect(room(code)!.closedAt).toBe(clock.t);
  });

  it('إغلاق غرفة تلعب بالهجر يُنهي مباراتها (يبدأ الاحتفاظ منه)، وإغلاق غرفة منتظرة يسجّل closedAt فقط', async () => {
    const a = uid(); const b = uid();
    const { code } = await svc.createRoom(a, 'أ');
    await svc.joinRoom(b, 'ب', code);
    await svc.setReady(a, code, true); await svc.setReady(b, code, true);
    clock.t += 3000;
    const { matchId } = await svc.startMatch(a, code);
    expect(store.read(`cbMatchEnds/${matchId}`)).toBeUndefined();
    clock.t += 31 * 60_000 * 7; // مهجورة (أكثر من 3 ساعات)
    expect(await err(svc.touch(a, code))).toBe('no-room'); // تُغلق كسولاً
    expect(room(code)!.status).toBe('closed');
    expect(store.read<{ endedAt: number }>(`cbMatchEnds/${matchId}`)!.endedAt).toBe(clock.t);
    const c = uid();
    const w = await svc.createRoom(c, 'ج');
    clock.t += HALF;
    expect(await err(svc.touch(c, w.code))).toBe('no-room');
    expect(room(w.code)!.closedAt).toBe(clock.t);
  });

  it('التنظيف يُستدعى عند أول تواصل لاحق (إنشاء غرفة) بحد أقصى مرة كل دقيقة', async () => {
    const a = uid();
    const { code } = await svc.createRoom(a, 'أ');
    await svc.leaveRoom(a, code);                        // مغلقة
    clock.t += 7 * 24 * 3_600_000 + 1;
    expect(room(code)).toBeDefined();
    await svc.createRoom(uid(), 'ب');                    // أول تواصل: ينظّف
    expect(room(code)).toBeUndefined();
  });

  it('الحد الأقصى لكل تنظيف يُحترم', async () => {
    for (let i = 0; i < 5; i++) { const u = uid(); const { code } = await svc.createRoom(u, 'س'); await svc.leaveRoom(u, code); }
    clock.t += 8 * 24 * 3_600_000;
    expect(await svc.sweep(2)).toEqual({ closed: 0, rooms: 2, matches: 0 });
    expect(await svc.sweep(2)).toEqual({ closed: 0, rooms: 2, matches: 0 });
    expect(await svc.sweep(2)).toEqual({ closed: 0, rooms: 1, matches: 0 });
  });

  it('مباراة غير منتهية لا تُحذف أبداً حتى لو لم توجد غرفة تشير إليها، ومباراة منتهية يتيمة تُحذف بعد المدة', async () => {
    const t = clock.t;
    await store.run(async (tx) => {
      for (const id of ['open-orphan', 'ended-orphan']) { tx.set(`cbMatches/${id}`, { code: 'K1111', state: {}, createdAt: t }); tx.set(`cbViews/${id}`, { code: 'K1111', view: {} }); }
      tx.set('cbMatchEnds/ended-orphan', { endedAt: t });
    });
    clock.t += 7 * 24 * 3_600_000 - 1;
    expect((await svc.sweep()).matches).toBe(0);
    clock.t += 2;
    expect((await svc.sweep()).matches).toBe(1);
    expect(store.read('cbMatches/ended-orphan')).toBeUndefined();
    expect(store.read('cbViews/ended-orphan')).toBeUndefined();
    clock.t += 365 * 24 * 3_600_000;                                // بعد سنة
    expect((await svc.sweep()).matches).toBe(0);
    expect(store.read('cbMatches/open-orphan')).toBeDefined();
    expect(store.read('cbViews/open-orphan')).toBeDefined();
  });
});

describe('خروج اللاعب ودخوله غرفة جديدة', () => {
  // تنظيف تلقائي معطّل هنا ليبقى الهجر «لم يُغلق بعد» (نافذة ما قبل التنظيف الكسول)
  beforeEach(() => {
    const rng = seeded(6);
    svc = new CbRoomService({ store, now: () => clock.t, randomInt: (k) => rng.int(k), newId: () => `m${++ids}`, noSweep: true });
  });
  it('يغادر ثم ينشئ/ينضم إلى غرفة جديدة، وتبقى القديمة لمن فيها بمضيف جديد', async () => {
    const [a, b, c] = [uid(), uid(), uid()];
    const { code: r1 } = await svc.createRoom(a, 'أ');
    await svc.joinRoom(b, 'ب', r1);
    await svc.setReady(a, r1, true); await svc.setReady(b, r1, true);
    expect(room(r1)!.startAt).not.toBeNull();
    expect(await err(svc.createRoom(a, 'أ'))).toBe('in-other-room'); // ما زال فيها
    await svc.leaveRoom(a, r1);
    expect(room(r1)).toMatchObject({ status: 'waiting', playerUids: [b], hostUid: b, ready: [], startAt: null });
    expect(store.read(`cbUser/${a}`)).toBeUndefined();
    const { code: r2 } = await svc.createRoom(a, 'أ');
    expect(room(r2)!.playerUids).toEqual([a]);
    await svc.joinRoom(c, 'ج', r2);
    expect(store.read(`cbUser/${a}`)).toEqual({ code: r2 });
    expect(room(r1)!.playerUids).toEqual([b]);
    expect(await err(svc.joinRoom(a, 'أ', r1))).toBe('in-other-room');
  });

  it('غرفة مهجورة لم تُغلق: الدخول إلى أخرى يخرجه منها ذرّياً ويُبقيها لمن بقي', async () => {
    const [a, b, c] = [uid(), uid(), uid()];
    const { code: old } = await svc.createRoom(a, 'أ');
    await svc.joinRoom(b, 'ب', old);
    await svc.setReady(a, old, true); await svc.setReady(b, old, true);
    const stamp = room(old)!.updatedAt;
    clock.t += HALF; // صارت مهجورة، ولم يلمسها أحد فلم تُغلق
    expect(room(old)!.status).toBe('waiting');
    const { code: host } = await svc.createRoom(c, 'ج');
    // أ ينضم إلى غرفة ج: يخرج من القديمة داخل المعاملة نفسها
    await svc.joinRoom(a, 'أ', host);
    expect(store.read(`cbUser/${a}`)).toEqual({ code: host });
    expect(room(host)!.playerUids).toEqual([c, a]);
    expect(room(old)).toMatchObject({ status: 'waiting', playerUids: [b], hostUid: b, ready: [], startAt: null, updatedAt: stamp, closedAt: null });
    // بقيت مهجورة: أول تواصل من ب يغلقها كسولاً
    expect(await err(svc.touch(b, old))).toBe('no-room');
    expect(room(old)!.status).toBe('closed');
  });

  it('آخر عضو في غرفة مهجورة يخرج منها فتُغلق (closedAt) ولا يبقى أحد', async () => {
    const [a, c] = [uid(), uid()];
    const { code: old } = await svc.createRoom(a, 'أ');
    clock.t += HALF;
    const { code: fresh } = await svc.createRoom(uid(), 'س');
    const target = await svc.createRoom(c, 'ج');
    await svc.joinRoom(a, 'أ', target.code);
    expect(room(old)).toMatchObject({ status: 'closed', playerUids: [], closedAt: clock.t });
    expect(room(fresh)!.status).toBe('waiting');
  });

  it('فشل الدخول (غرفة ممتلئة) لا يُخرج اللاعب من غرفته القديمة المهجورة: لا كتابة جزئية', async () => {
    const [a, b] = [uid(), uid()];
    const { code: old } = await svc.createRoom(a, 'أ');
    await svc.joinRoom(b, 'ب', old);
    clock.t += HALF;
    const host = uid();
    const { code: full } = await svc.createRoom(host, 'م');
    for (let i = 0; i < 5; i++) await svc.joinRoom(uid(), `ل${i}`, full);
    const before = structuredClone(room(old));
    expect(await err(svc.joinRoom(a, 'أ', full))).toBe('room-full');
    expect(room(old)).toEqual(before);
    expect(store.read(`cbUser/${a}`)).toEqual({ code: old });
  });

  it('التنظيف التلقائي مفعّل: الإنشاء بعد هجر مباراة جارية يغلق غرفتها القديمة وينهي مباراتها دون حذفها', async () => {
    const rng = seeded(7);
    const live = new CbRoomService({ store, now: () => clock.t, randomInt: (k) => rng.int(k), newId: () => `m${++ids}` });
    const [a, b] = [uid(), uid()];
    const { code } = await live.createRoom(a, 'أ');
    await live.joinRoom(b, 'ب', code);
    await live.setReady(a, code, true); await live.setReady(b, code, true);
    clock.t += 3000;
    const { matchId } = await live.startMatch(a, code);
    clock.t += 4 * 3_600_000;
    await live.createRoom(a, 'أ');                 // أول تواصل لاحق: ينظّف ثم ينشئ
    expect(room(code)).toMatchObject({ status: 'closed', closedAt: clock.t });
    expect(store.read(`cbMatches/${matchId}`)).toBeDefined();
    expect(store.read<{ endedAt: number }>(`cbMatchEnds/${matchId}`)!.endedAt).toBe(clock.t);
  });
});
