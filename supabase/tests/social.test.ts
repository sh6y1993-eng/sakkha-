import { beforeEach, describe, expect, it } from 'vitest';
import type { GameError } from '../functions/_shared/engine/engine.ts';
import type { PublicMatch } from '../functions/_shared/engine/view.ts';
import { CHALLENGE_TARGET, GameService, kuwaitDay } from '../functions/_shared/service.ts';
import { MemoryStore } from './memoryStore.ts';

let store: MemoryStore;
let svc: GameService;
let clock: number;
let ids: number;
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

beforeEach(() => {
  store = new MemoryStore();
  clock = Date.UTC(2026, 11, 15, 9, 0); // 12:00 بتوقيت الكويت
  ids = 0;
  svc = new GameService({
    store, now: () => clock,
    randomInt: (n) => Math.floor(Math.random() * n),
    newId: () => `match-${String(++ids).padStart(6, '0')}`,
  });
});

const code = async (fn: () => Promise<unknown>) => { try { await fn(); return 'no-error'; } catch (e) { return (e as GameError).code; } };
const stats = () => store.read<any>(`playerStats/${A}`);

async function playMatch() {
  const { code: c } = await svc.createRoom(A, 'سالم');
  await svc.joinRoom(B, 'نورة', c);
  await svc.setReady(A, c, true); await svc.setReady(B, c, true); clock += 3000;
  const { matchId } = await svc.startMatch(A, c);
  const m = () => store.read<PublicMatch>(`matches/${matchId}`);
  while (m().status === 'playing') {
    const v = m();
    if (v.pending) await svc.playAction(v.pending.defender, matchId, { type: 'shield', use: true }, v.version);
    else await svc.playAction(v.turn, matchId, { type: 'draw' }, v.version);
  }
  await svc.leaveRoom(A, c);
}

describe('يوم الكويت', () => {
  it('يتبدّل اليوم عند منتصف الليل بتوقيت الكويت لا UTC', () => {
    expect(kuwaitDay(Date.UTC(2026, 11, 15, 20, 59))).toBe('2026-12-15');
    expect(kuwaitDay(Date.UTC(2026, 11, 15, 21, 0))).toBe('2026-12-16');
  });
});

describe('التحدي اليومي', () => {
  it('يعدّ المباريات المكتملة ويُنجز عند الثالثة مرة واحدة في اليوم', async () => {
    await playMatch();
    expect(stats()).toMatchObject({ games: 1, daily: { '2026-12-15': 1 }, challengeDays: 0 });
    await playMatch(); await playMatch();
    expect(stats().challengeDays).toBe(1);
    await playMatch();
    expect(stats()).toMatchObject({ games: 4, daily: { '2026-12-15': 4 }, challengeDays: 1 });
    expect(CHALLENGE_TARGET).toBe(3);
  }, 60_000);

  it('اليوم الجديد يبدأ من الصفر ويُحسب يوم إنجاز ثانٍ', async () => {
    for (let i = 0; i < 3; i++) await playMatch();
    clock += 24 * 3600_000;
    await playMatch();
    expect(stats().daily).toMatchObject({ '2026-12-15': 3, '2026-12-16': 1 });
    expect(stats().challengeDays).toBe(1);
    for (let i = 0; i < 2; i++) await playMatch();
    expect(stats().challengeDays).toBe(2);
  }, 90_000);

  it('المغادرة أثناء اللعب لا تُحسب', async () => {
    const { code: c } = await svc.createRoom(A, 'سالم');
    await svc.joinRoom(B, 'نورة', c);
    await svc.setReady(A, c, true); await svc.setReady(B, c, true); clock += 3000;
    await svc.startMatch(A, c);
    await svc.leaveRoom(B, c);
    expect(stats()).toBeUndefined();
  });
});

describe('الأصدقاء', () => {
  async function profiles() {
    const a = await svc.ensureProfile(A, 'سالم');
    const b = await svc.ensureProfile(B, 'نورة');
    return { a: a.code, b: b.code };
  }
  it('كود الصداقة ثابت ويتغير الاسم فقط', async () => {
    const first = await svc.ensureProfile(A, 'سالم');
    expect(first.code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    expect((await svc.ensureProfile(A, 'سالم 2')).code).toBe(first.code);
    expect(store.read<any>(`profiles/${A}`).name).toBe('سالم 2');
    expect(await code(() => svc.ensureProfile(A, '  '))).toBe('bad-name');
  });
  it('الإضافة بالكود متبادلة، وترفض كودك والمكرر والمجهول', async () => {
    const { a, b } = await profiles();
    expect(await svc.addFriend(A, b)).toEqual({ name: 'نورة' });
    expect(store.read<any>(`friendships/${A}/${B}`)).toMatchObject({ uid: B, name: 'نورة', code: b });
    expect(store.read<any>(`friendships/${B}/${A}`)).toMatchObject({ name: 'سالم', code: a });
    expect(await code(() => svc.addFriend(A, b))).toBe('already');
    expect(await code(() => svc.addFriend(B, a))).toBe('already');
    expect(await code(() => svc.addFriend(A, a))).toBe('self');
    expect(await code(() => svc.addFriend(A, 'ZZZZZZ'))).toBe('no-player');
    expect(await code(() => svc.addFriend(A, 'abc'))).toBe('bad-code');
    expect(await code(() => svc.addFriend(C, b))).toBe('no-profile');
  });
  it('الدعوة: للصديق فقط ولغرفة المضيف المنتظرة فقط', async () => {
    const { b } = await profiles();
    const { code: room } = await svc.createRoom(A, 'سالم');
    expect(await code(() => svc.inviteFriend(A, B, room))).toBe('not-friend');
    await svc.addFriend(A, b);
    await svc.inviteFriend(A, B, room);
    expect(store.read<any>(`invites/${B}`)).toMatchObject({ fromUid: A, fromName: 'سالم', code: room });
    expect(await code(() => svc.inviteFriend(B, A, room))).toBe('bad-room');
    await svc.joinRoom(B, 'نورة', room);
    expect(await code(() => svc.inviteFriend(A, B, room))).toBe('bad-room');
    expect(await code(() => svc.inviteFriend(A, 'x', room))).toBe('bad-id');
    await svc.dismissInvite(B);
    expect(store.read(`invites/${B}`)).toBeUndefined();
  });
});
