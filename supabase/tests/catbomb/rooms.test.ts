/**
 * P2-أ: اختبارات خدمة الغرف (مخزن ذاكرة فقط): الرمز، الجاهزية، العدّ، البدء، الإعادة، المتفرجون، الخصوصية.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { CbRoomService, cleanCode, cleanName } from '../../functions/_shared/catbomb/rooms.ts';
import type { CbRoom, RoomView } from '../../functions/_shared/catbomb/rooms.ts';
import { MemoryCbStore } from '../../functions/_shared/catbomb/store.ts';
import { publicView } from '../../functions/_shared/catbomb/view.ts';
import type { PublicView } from '../../functions/_shared/catbomb/view.ts';
import type { CbError } from '../../functions/_shared/catbomb/types.ts';
import { playBotGame } from './bot.ts';
import { seeded } from './helpers.ts';

let store: MemoryCbStore;
let svc: CbRoomService;
let clock: number;
let ids: number;
let rnd: { int(n: number): number };

const mkSvc = (randomInt?: (n: number) => number) => new CbRoomService({
  store, now: () => clock, randomInt: randomInt ?? ((n) => rnd.int(n)), newId: () => `match-${String(++ids).padStart(6, '0')}`,
});

beforeEach(() => {
  store = new MemoryCbStore();
  clock = 5_000_000; ids = 0; rnd = seeded(2026);
  svc = mkSvc();
});

const err = async (p: Promise<unknown>): Promise<string> => p.then(() => 'no-error', (e: CbError) => e.code);
const room = (c: string) => store.read<CbRoom>(`cbRooms/${c}`)!;
const U = (i: number) => `user-${i}`;

/** غرفة بها n لاعبين (1..n)، المضيف user-1. */
async function lobby(n: number): Promise<string> {
  const { code } = await svc.createRoom(U(1), 'لاعب 1');
  for (let i = 2; i <= n; i++) await svc.joinRoom(U(i), `لاعب ${i}`, code);
  return code;
}
async function readyAll(code: string): Promise<void> {
  for (const u of room(code).playerUids) await svc.setReady(u, code, true);
}
async function startedRoom(n: number): Promise<{ code: string; matchId: string }> {
  const code = await lobby(n);
  await readyAll(code);
  clock += 3000;
  const { matchId } = await svc.startMatch(U(1), code);
  return { code, matchId };
}
/** يحاكي نهاية المباراة: يستبدل الصورة العلنية بصورة مباراة منتهية فعلية من المحرك لنفس اللاعبين. */
async function endMatch(code: string, matchId: string, n: number): Promise<void> {
  const final = playBotGame(n, 4242 + n);
  expect(final.state.phase).toBe('ended');
  // أسماء اللاعبين في المباراة المنتهية u0..، فنُعيد تسميتها لتطابق الغرفة
  const view = publicView(final.state);
  view.players = view.players.map((p, i) => ({ ...p, uid: room(code).matchPlayers[i] }));
  await store.run(async (tx) => { tx.set(`cbViews/${matchId}`, { code, view }); });
}
/** يجعل لاعباً مُقصى في الصورة العلنية (لاختبار المتفرجين). */
async function eliminate(matchId: string, uid: string, status: 'bomb' | 'withdrawn' = 'bomb'): Promise<void> {
  const cur = store.read<{ code: string; view: PublicView }>(`cbViews/${matchId}`)!;
  const view = { ...cur.view, players: cur.view.players.map((p) => (p.uid === uid ? { ...p, status, exitIndex: 1, handCount: 0 } : p)) };
  await store.run(async (tx) => { tx.set(`cbViews/${matchId}`, { code: cur.code, view }); });
}

describe('رمز الغرفة: حرف + 4 أرقام', () => {
  it('الرموز المولّدة بالشكل المطلوب وبلا I وL وO، ومتنوعة', async () => {
    const seen = new Set<string>();
    for (let i = 1; i <= 120; i++) {
      const { code } = await svc.createRoom(`solo-${i}`, 'س');
      expect(code).toMatch(/^[A-HJKMNP-Z]\d{4}$/);
      expect(code).not.toMatch(/[ILO]/);
      seen.add(code);
    }
    expect(seen.size).toBe(120);
  });
  it('cleanCode يقبل الأحرف الصغيرة والمسافات والأرقام العربية والفارسية ويرفض غير ذلك', () => {
    expect(cleanCode(' k4821 ')).toBe('K4821');
    expect(cleanCode('K٤٨٢١')).toBe('K4821');
    expect(cleanCode('K۴۸۲۱')).toBe('K4821');
    for (const bad of ['', 'K482', 'K48210', '48210', 'KK821', 'I4821', 'L4821', 'O4821', 'K48 21', 'ك4821', null, 4821, undefined, {}]) {
      expect(() => cleanCode(bad), String(bad)).toThrow();
    }
  });
  it('تصادم الرمز: لا يُعاد استخدام رمز غرفة حية، ويُعاد بعد إغلاقها أو هجرها', async () => {
    const fixed = mkSvc(() => 0); // دائماً A0000
    const { code } = await fixed.createRoom(U(1), 'أ');
    expect(code).toBe('A0000');
    expect(await err(fixed.createRoom(U(2), 'ب'))).toBe('busy'); // الرمز الوحيد المتاح مشغول
    await fixed.leaveRoom(U(1), code); // تُغلق
    expect((await fixed.createRoom(U(2), 'ب')).code).toBe('A0000');
    clock += 31 * 60_000; // مهجورة
    expect((await fixed.createRoom(U(3), 'ج')).code).toBe('A0000');
  });
});

describe('الاسم والصورة', () => {
  it('الاسم: يُقصّ، تُحذف رموز التحكم والاتجاه، 1–20 حرفاً', async () => {
    expect(cleanName('  سالم  ')).toBe('سالم');
    expect(cleanName('سا\u202eلم\u0000')).toBe('سالم');
    expect(cleanName('ا'.repeat(20))).toHaveLength(20);
    for (const bad of ['', '   ', 'ا'.repeat(21), '\u202e\u200b', null, 5]) expect(() => cleanName(bad)).toThrow();
    expect(await err(svc.createRoom(U(1), '   '))).toBe('bad-name');
  });
  it('الصورة خارج 0–9 أو غير صحيحة تصير 0', async () => {
    const { code } = await svc.createRoom(U(1), 'س', { avatar: 99 });
    await svc.joinRoom(U(2), 'ص', code, 7);
    await svc.joinRoom(U(3), 'ع', code, 'x');
    expect(room(code).avatars).toEqual({ [U(1)]: 0, [U(2)]: 7, [U(3)]: 0 });
  });
});

describe('الانضمام والسعة وحالة الغرفة', () => {
  it('الانضمام وإعادة الانضمام بلا تكرار، والسعة 6', async () => {
    const code = await lobby(2);
    expect((await svc.joinRoom(U(2), 'لاعب 2', code)).code).toBe(code); // عودة العضو
    expect(room(code).playerUids).toEqual([U(1), U(2)]);
    for (let i = 3; i <= 6; i++) await svc.joinRoom(U(i), `لاعب ${i}`, code);
    expect(await err(svc.joinRoom(U(7), 'سابع', code))).toBe('room-full');
    expect(room(code).playerUids).toHaveLength(6);
  });
  it('رمز غير موجود → no-room، ورمز خاطئ الشكل → bad-code', async () => {
    expect(await err(svc.joinRoom(U(1), 'س', 'K4821'))).toBe('no-room');
    expect(await err(svc.joinRoom(U(1), 'س', '4821'))).toBe('bad-code');
  });
  it('لا انضمام لغرفة تلعب أو في مرحلة الإعادة', async () => {
    const { code, matchId } = await startedRoom(2);
    expect(await err(svc.joinRoom(U(9), 'غريب', code))).toBe('match-in-progress');
    await endMatch(code, matchId, 2);
    await svc.onMatchEnded(code);
    expect(await err(svc.joinRoom(U(9), 'غريب', code))).toBe('room-busy');
  });
  it('لاعب في غرفة لا ينشئ ولا ينضم لأخرى (in-other-room) حتى يغادر', async () => {
    const a = await lobby(2);
    const e = await svc.createRoom(U(5), 'خامس');
    expect(await err(svc.joinRoom(U(1), 'ل', e.code))).toBe('in-other-room');
    expect(await err(svc.createRoom(U(1), 'ل'))).toBe('in-other-room');
    await svc.leaveRoom(U(1), a);
    expect((await svc.joinRoom(U(1), 'ل', e.code)).code).toBe(e.code);
  });
  it('الانضمام المتزامن: 7 لاعبين جدد إلى غرفة بها مضيف → 5 فقط ينجحون والباقي room-full', async () => {
    const { code } = await svc.createRoom(U(1), 'م');
    const res = await Promise.all(Array.from({ length: 7 }, (_, i) => err(svc.joinRoom(U(i + 2), `ل${i}`, code))));
    expect(res.filter((r) => r === 'no-error')).toHaveLength(5);
    expect(res.filter((r) => r === 'room-full')).toHaveLength(2);
    expect(room(code).playerUids).toHaveLength(6);
  });
});

describe('الجاهزية والعدّ التنازلي (3 ثوانٍ)', () => {
  it('لا جاهزية بلاعب واحد، ولا جاهزية لغريب', async () => {
    const { code } = await svc.createRoom(U(1), 'م');
    expect(await err(svc.setReady(U(1), code, true))).toBe('not-enough-players');
    await svc.joinRoom(U(2), 'ب', code);
    expect(await err(svc.setReady('غريب', code, true))).toBe('not-member');
    expect(await err(svc.setReady(U(1), code, 'yes'))).toBe('bad-request');
  });
  it('العدّ يبدأ فقط حين يجهز الجميع، ويلغيه سحب الجاهزية، وإعادة «جاهز» لا تعيد ضبطه', async () => {
    const code = await lobby(3);
    expect((await svc.setReady(U(1), code, true)).startAt).toBeNull();
    expect((await svc.setReady(U(2), code, true)).startAt).toBeNull();
    const r = await svc.setReady(U(3), code, true);
    expect(r.startAt).toBe(clock + 3000);
    clock += 1500;
    expect((await svc.setReady(U(3), code, true)).startAt).toBe(r.startAt); // لم يُعاد ضبطه
    expect((await svc.setReady(U(2), code, false)).startAt).toBeNull(); // إلغاء
    expect(room(code).startAt).toBeNull();
    expect((await svc.setReady(U(2), code, true)).startAt).toBe(clock + 3000); // عدّ جديد
  });
  it('انضمام لاعب جديد يصفّر الجاهزية والعدّ', async () => {
    const code = await lobby(2);
    await readyAll(code);
    expect(room(code).startAt).not.toBeNull();
    await svc.joinRoom(U(3), 'ثالث', code);
    expect(room(code).ready).toEqual([]);
    expect(room(code).startAt).toBeNull();
  });
  it('مغادرة لاعب أثناء العدّ تلغيه وتصفّر الجاهزية، ويتحول المضيف إن غادر', async () => {
    const code = await lobby(3);
    await readyAll(code);
    await svc.leaveRoom(U(1), code);
    expect(room(code)).toMatchObject({ ready: [], startAt: null, hostUid: U(2), playerUids: [U(2), U(3)] });
    expect(await err(svc.startMatch(U(2), code))).toBe('not-ready');
  });
  it('المغادرة حتى الفراغ تغلق الغرفة، ويستطيع الجميع بعدها إنشاء غرف جديدة', async () => {
    const code = await lobby(2);
    expect((await svc.leaveRoom(U(1), code)).closed).toBe(false);
    expect((await svc.leaveRoom(U(2), code)).closed).toBe(true);
    expect(room(code).status).toBe('closed');
    expect(await err(svc.joinRoom(U(3), 'ج', code))).toBe('no-room');
    expect(await err(svc.createRoom(U(1), 'م'))).toBe('no-error');
  });
});

describe('بدء المباراة', () => {
  it('لا بدء قبل انتهاء الثواني الثلاث (2999ms) ويبدأ عند 3000ms، والتكرار آمن', async () => {
    const code = await lobby(2);
    await readyAll(code);
    clock += 2999;
    expect(await err(svc.startMatch(U(1), code))).toBe('not-ready');
    clock += 1;
    const a = await svc.startMatch(U(2), code);
    const b = await svc.startMatch(U(1), code);
    expect(b.matchId).toBe(a.matchId);
    expect(room(code)).toMatchObject({ status: 'playing', matchId: a.matchId, matchNo: 1, ready: [], startAt: null });
    expect(ids).toBe(1); // مباراة واحدة فقط
  });
  it('الاستدعاء المتزامن من كل الأعضاء ينشئ مباراة واحدة', async () => {
    const code = await lobby(4);
    await readyAll(code);
    clock += 3000;
    const res = await Promise.all([1, 2, 3, 4].map((i) => svc.startMatch(U(i), code)));
    expect(new Set(res.map((r) => r.matchId)).size).toBe(1);
    expect(ids).toBe(1);
  });
  it('غير عضو لا يبدأ، ولا بدء إن لم يجهز الجميع أو بعد تراجع أحدهم', async () => {
    const code = await lobby(2);
    await svc.setReady(U(1), code, true);
    clock += 5000;
    expect(await err(svc.startMatch(U(1), code))).toBe('not-ready');
    await svc.setReady(U(2), code, true);
    expect(await err(svc.startMatch('غريب', code))).toBe('not-member');
    await svc.setReady(U(2), code, false);
    clock += 5000;
    expect(await err(svc.startMatch(U(1), code))).toBe('not-ready');
  });
  it('ما يُخزَّن: مباراة سرية، صورة علنية بلا أسرار، وصف خاص لكل لاعب بست بطاقات', async () => {
    for (const n of [2, 4, 6]) {
      store = new MemoryCbStore(); svc = mkSvc();
      const { code, matchId } = await startedRoom(n);
      const secret = store.read<{ state: { players: { uid: string; hand: string[] }[]; deck: string[] } }>(`cbMatches/${matchId}`)!;
      expect(secret.state.players).toHaveLength(n);
      const pub = store.read<{ view: PublicView }>(`cbViews/${matchId}`)!;
      const txt = JSON.stringify(pub);
      expect(txt).not.toMatch(/"(hand|deck|peek)":/);
      expect(pub.view.deckCount).toBe({ 2: 31, 3: 27, 4: 23, 5: 19, 6: 15 }[n]!);
      for (const uid of room(code).playerUids) {
        const row = store.read<{ hand: string[]; peek: null }>(`cbPrivate/${matchId}/${uid}`)!;
        expect(row.hand).toHaveLength(6);
        expect(row.hand.filter((c) => c === 'defuse').length).toBeGreaterThanOrEqual(1);
        expect(row.peek).toBeNull();
      }
    }
  });
  it('ترتيب الجلوس مأخوذ من الخلط العشوائي للمحرك: كل لاعب يظهر في مقاعد مختلفة عبر المباريات', async () => {
    const firsts = new Set<string>();
    for (let i = 0; i < 40; i++) {
      store = new MemoryCbStore(); svc = mkSvc();
      const { matchId } = await startedRoom(4);
      firsts.add(store.read<{ view: PublicView }>(`cbViews/${matchId}`)!.view.players[0].uid);
    }
    expect(firsts.size).toBe(4);
  });
});

describe('الإعادة', () => {
  it('الإعادة متاحة فقط بعد نهاية المباراة، وتنتقل الغرفة إلى finished عبر onMatchEnded (آمن التكرار)', async () => {
    const { code, matchId } = await startedRoom(3);
    expect(await err(svc.requestRematch(U(1), code))).toBe('bad-state');
    expect((await svc.onMatchEnded(code)).changed).toBe(false); // لم تنتهِ بعد
    await endMatch(code, matchId, 3);
    expect((await svc.onMatchEnded(code)).changed).toBe(true);
    expect((await svc.onMatchEnded(code)).changed).toBe(false);
    expect(room(code).status).toBe('finished');
  });
  it('تبدأ الإعادة فور طلب كل من بقي، بمباراة جديدة ورقم جديد، وجاهزية مصفّرة', async () => {
    const { code, matchId } = await startedRoom(3);
    await endMatch(code, matchId, 3); await svc.onMatchEnded(code);
    expect(await svc.requestRematch(U(1), code)).toEqual({ started: false, matchId: null });
    expect(await svc.requestRematch(U(2), code)).toEqual({ started: false, matchId: null });
    expect(room(code).rematch).toEqual([U(1), U(2)]);
    const last = await svc.requestRematch(U(3), code);
    expect(last.started).toBe(true);
    expect(last.matchId).not.toBe(matchId);
    expect(room(code)).toMatchObject({ status: 'playing', matchNo: 2, rematch: [], ready: [], startAt: null });
    expect(await err(svc.requestRematch(U(1), code))).toBe('bad-state'); // لا إعادة مزدوجة
  });
  it('سحب طلب الإعادة يمنع البدء، والغريب مرفوض', async () => {
    const { code, matchId } = await startedRoom(2);
    await endMatch(code, matchId, 2); await svc.onMatchEnded(code);
    await svc.requestRematch(U(1), code);
    await svc.requestRematch(U(1), code, false);
    expect((await svc.requestRematch(U(2), code)).started).toBe(false);
    expect(await err(svc.requestRematch('غريب', code))).toBe('not-member');
  });
  it('مغادرة أحدهم في مرحلة الإعادة: يبدأ الباقون إن كانوا كلهم طالبين، وإلا ينتظرون', async () => {
    const { code, matchId } = await startedRoom(3);
    await endMatch(code, matchId, 3); await svc.onMatchEnded(code);
    await svc.requestRematch(U(1), code); await svc.requestRematch(U(2), code);
    const l = await svc.leaveRoom(U(3), code);
    expect(l.matchId).not.toBeNull(); // بقي اثنان وكلاهما طلب
    expect(room(code)).toMatchObject({ status: 'playing', playerUids: [U(1), U(2)], matchPlayers: [U(1), U(2)] });
    // حالة الانتظار
    store = new MemoryCbStore(); svc = mkSvc();
    const r2 = await startedRoom(3);
    await endMatch(r2.code, r2.matchId, 3); await svc.onMatchEnded(r2.code);
    await svc.requestRematch(U(1), r2.code);
    const l2 = await svc.leaveRoom(U(3), r2.code);
    expect(l2.matchId).toBeNull();
    expect(room(r2.code)).toMatchObject({ status: 'finished', rematch: [U(1)] });
  });
  it('إن بقي لاعب واحد بعد المغادرة تعود الغرفة إلى الانتظار ويقدر ينتظر آخرين', async () => {
    const { code, matchId } = await startedRoom(2);
    await endMatch(code, matchId, 2); await svc.onMatchEnded(code);
    await svc.requestRematch(U(1), code);
    await svc.leaveRoom(U(2), code);
    expect(room(code)).toMatchObject({ status: 'waiting', rematch: [], playerUids: [U(1)], hostUid: U(1) });
    expect((await svc.joinRoom(U(8), 'جديد', code)).code).toBe(code);
  });
});

describe('المتفرجون (المُقصَون فقط) والخصوصية', () => {
  const keysAt = (o: unknown, key: string, path = '$'): string[] => {
    if (Array.isArray(o)) return o.flatMap((x, i) => keysAt(x, key, `${path}[${i}]`));
    if (o && typeof o === 'object') return Object.entries(o).flatMap(([k, v]) => (k === key ? [`${path}.${k}`] : []).concat(keysAt(v, key, `${path}.${k}`)));
    return [];
  };

  it('اللاعب الحي: صورة علنية + يده فقط (6 بطاقات)، ولا يرى يد غيره ولا الرزمة', async () => {
    const { code, matchId } = await startedRoom(3);
    const v = await svc.getRoomView(U(2), code);
    expect(v.role).toBe('player');
    expect(v.me!.hand).toHaveLength(6);
    expect(v.me!.hand).toEqual(store.read<{ hand: string[] }>(`cbPrivate/${matchId}/${U(2)}`)!.hand);
    expect(keysAt(v, 'hand')).toEqual(['$.me.hand']);
    expect(keysAt(v, 'deck')).toEqual([]);
    expect(keysAt(v, 'peek')).toEqual(['$.me.peek']);
    // أعداد الأيدي علنية والأنواع لا
    expect(v.match!.players.every((p) => p.handCount === 6)).toBe(true);
    // يد لاعب آخر لا تظهر في أي مكان من استجابتي
    const other = store.read<{ hand: string[] }>(`cbPrivate/${matchId}/${U(3)}`)!.hand.join(',');
    expect(JSON.stringify(v)).not.toContain(other);
  });
  it('المُقصى يصير متفرجاً: صورة علنية فقط بلا صف خاص، ولا يستطيع الحي أن يتفرج على غيره', async () => {
    const { code, matchId } = await startedRoom(3);
    await eliminate(matchId, U(2));
    const spec = await svc.getRoomView(U(2), code);
    expect(spec.role).toBe('spectator');
    expect(spec.me).toBeNull();
    expect(keysAt(spec, 'hand')).toEqual([]);
    expect(keysAt(spec, 'peek')).toEqual([]);
    const alive = await svc.getRoomView(U(1), code);
    expect(alive.role).toBe('player');
    expect(spec.match).toEqual(alive.match); // المتفرج يرى ما يراه الجميع بالضبط
    await eliminate(matchId, U(3), 'withdrawn');
    expect((await svc.getRoomView(U(3), code)).role).toBe('spectator'); // المنسحب كذلك
  });
  it('غير الأعضاء لا يتفرجون: not-member', async () => {
    const { code } = await startedRoom(2);
    expect(await err(svc.getRoomView('غريب', code))).toBe('not-member');
  });
  it('الحي لا يغادر مباراة جارية من الغرفة، والمُقصى يغادر بحرية دون إيقاف المباراة', async () => {
    const { code, matchId } = await startedRoom(3);
    expect(await err(svc.leaveRoom(U(1), code))).toBe('match-in-progress');
    await eliminate(matchId, U(2));
    await svc.leaveRoom(U(2), code);
    expect(room(code)).toMatchObject({ status: 'playing', playerUids: [U(1), U(3)], matchPlayers: [U(1), U(2), U(3)] });
    expect(await err(svc.getRoomView(U(2), code))).toBe('not-member');
    expect((await svc.getRoomView(U(1), code)).role).toBe('player');
  });
  it('في المباراة المنتهية والإعادة: الجميع لاعبون ويرون النتيجة العلنية فقط', async () => {
    const { code, matchId } = await startedRoom(3);
    await endMatch(code, matchId, 3); await svc.onMatchEnded(code);
    const v = await svc.getRoomView(U(1), code);
    expect(v.status).toBe('finished');
    expect(v.role).toBe('player');
    expect(v.match!.result).not.toBeNull();
    expect(v.me).toBeNull();
    expect(keysAt(v, 'hand')).toEqual([]);
  });
  it('عرض الانتظار: الجاهزية والعدّ التنازلي المتبقي بتوقيت الخادم', async () => {
    const code = await lobby(2);
    await readyAll(code);
    clock += 1200;
    const v: RoomView = await svc.getRoomView(U(1), code);
    expect(v).toMatchObject({ status: 'waiting', capacity: 6, countdownMs: 1800, matchId: null, match: null, me: null });
    expect(v.players.map((p) => p.ready)).toEqual([true, true]);
  });
});

describe('التنظيف الكسول للغرف المهجورة', () => {
  it('غرفة انتظار بلا نشاط 30 دقيقة تُغلق عند أول تواصل، ولا تمنع أصحابها من غرف جديدة', async () => {
    const code = await lobby(2);
    clock += 30 * 60_000 + 1;
    expect(await err(svc.joinRoom(U(3), 'ثالث', code))).toBe('no-room');
    expect(room(code).status).toBe('closed');
    expect(await err(svc.createRoom(U(1), 'م'))).toBe('no-error'); // مؤشر العضوية القديم لا يحجبه
  });
  it('نبضة touch تمدّ حياة الغرفة', async () => {
    const code = await lobby(2);
    for (let i = 0; i < 4; i++) { clock += 20 * 60_000; await svc.touch(U(1), code); }
    expect((await svc.getRoomView(U(2), code)).status).toBe('waiting'); // مرّت 80 دقيقة لكن بنبضات
    expect(await err(svc.touch('غريب', code))).toBe('not-member');
  });
  it('غرفة تلعب لها مهلة أمان أطول (3 ساعات)', async () => {
    const { code } = await startedRoom(2);
    clock += 2 * 3_600_000;
    expect((await svc.getRoomView(U(1), code)).status).toBe('playing');
    clock += 1.1 * 3_600_000;
    expect(await err(svc.getRoomView(U(1), code))).toBe('no-room');
  });
});

describe('المخزن: ذرّية وقيود', () => {
  it('عملية فاشلة لا تترك كتابات جزئية (انضمام إلى غرفة ممتلئة)', async () => {
    const code = await lobby(6);
    const before = JSON.stringify(room(code));
    expect(await err(svc.joinRoom(U(9), 'تاسع', code))).toBe('room-full');
    expect(JSON.stringify(room(code))).toBe(before);
    expect(store.read(`cbUser/${U(9)}`)).toBeUndefined();
  });
  it('المخزن يرفض القراءة بعد الكتابة، وundefined، والمصفوفات المتداخلة', async () => {
    const s = new MemoryCbStore();
    await expect(s.run(async (tx) => { tx.set('a/1', { x: 1 }); await tx.get('a/1'); })).rejects.toThrow('قراءة بعد كتابة');
    await expect(s.run(async (tx) => { tx.set('a/1', { x: undefined }); })).rejects.toThrow('undefined');
    await expect(s.run(async (tx) => { tx.set('a/1', { x: [[1]] }); })).rejects.toThrow('متداخلة');
    expect(s.docs.size).toBe(0);
  });
  it('كل المستندات المخزنة (بما فيها حالة المحرك الكاملة) تجتاز قيود JSON', async () => {
    const { matchId } = await startedRoom(6); // لو خالفت الحالة القيود لفشلت set أصلاً
    expect(store.read(`cbMatches/${matchId}`)).toBeDefined();
  });
});
