import { beforeEach, describe, expect, it } from 'vitest';
import type { GameError } from '../functions/_shared/engine/engine.ts';
import type { PublicMatch } from '../functions/_shared/engine/view.ts';
import { GameService, type Room } from '../functions/_shared/service.ts';
import { AI_UID } from '../functions/_shared/engine/ai.ts';
import { aiTierOf, levelOf, levelProgress, xpAward, xpToReach } from '../functions/_shared/engine/table.ts';
import { MemoryStore } from './memoryStore.ts';

let store: MemoryStore;
let svc: GameService;
let clock: number;
let ids: number;

beforeEach(() => {
  store = new MemoryStore();
  clock = 1_000_000; ids = 0;
  svc = new GameService({
    store, now: () => clock,
    randomInt: (n) => Math.floor(Math.random() * n),
    newId: () => `match-${String(++ids).padStart(6, '0')}`,
  });
});

const code = async (p: Promise<unknown>) => p.then(() => 'no-error', (e: GameError) => e.code);
const match = (id: string) => store.read<PublicMatch>(`matches/${id}`);
const room = (c: string) => store.read<Room>(`rooms/${c}`);

async function table() {
  const { code: c } = await svc.createRoom('host-uid', 'سالم');
  await svc.joinRoom('guest-uid', 'نورة', c);
  await svc.setReady('host-uid', c, true);
  await svc.setReady('guest-uid', c, true);
  clock += 3000;
  const { matchId } = await svc.startMatch('host-uid', c);
  return { c, matchId };
}

async function playOut(matchId: string) {
  while (match(matchId).status === 'playing') {
    const m = match(matchId);
    if (m.pending) await svc.playAction(m.pending.defender, matchId, { type: 'shield', use: true }, m.version);
    else await svc.playAction(m.turn, matchId, { type: 'draw' }, m.version);
  }
}

describe('الجاهزية والعدّ التنازلي والصورة والرهان', () => {
  it('لا تبدأ المباراة إلا بعد جاهزية اللاعبين وانتهاء 3 ثوانٍ، وإلغاء الجاهزية يوقف العدّ', async () => {
    const { code: c } = await svc.createRoom('host-uid', 'سالم', { avatar: 1, stake: 5000 });
    expect(room(c)).toMatchObject({ stake: 5000, avatars: { 'host-uid': 1 }, ready: [], startAt: null });
    expect(await code(svc.setReady('host-uid', c, true))).toBe('not-ready');     // لا خصم بعد
    await svc.joinRoom('guest-uid', 'نورة', c, 0);
    expect(room(c).avatars).toEqual({ 'host-uid': 1, 'guest-uid': 0 });
    expect(await code(svc.setReady('x', c, true))).toBe('no-room');              // غريب
    await svc.setReady('host-uid', c, true);
    expect(room(c).startAt).toBeNull();                                          // واحد فقط جاهز
    await svc.setReady('guest-uid', c, true);
    expect(room(c).startAt).toBe(clock + 3000);
    expect(await code(svc.startMatch('host-uid', c))).toBe('not-ready');         // لم تنته 3 ثوانٍ
    clock += 2999;
    expect(await code(svc.startMatch('guest-uid', c))).toBe('not-ready');
    await svc.setReady('guest-uid', c, false);                                   // ألغى
    expect(room(c).startAt).toBeNull();
    clock += 10_000;
    expect(await code(svc.startMatch('host-uid', c))).toBe('not-ready');
    await svc.setReady('guest-uid', c, true);
    clock += 3000;
    const a = await svc.startMatch('guest-uid', c);                              // الضيف يستطيع البدء
    expect((await svc.startMatch('host-uid', c)).matchId).toBe(a.matchId);       // نفس المباراة، بلا ازدواج
    expect(room(c)).toMatchObject({ status: 'playing', ready: [], startAt: null });
  });
  it('الرهان والصورة: قيم غير مسموحة تُهمل', async () => {
    const { code: c } = await svc.createRoom('host-uid', 'سالم', { avatar: 99, stake: 777 });
    expect(room(c).stake).toBeUndefined();
    expect(room(c).avatars).toEqual({ 'host-uid': 0 });
  });
  it('خروج الضيف يمسح الجاهزية', async () => {
    const { code: c } = await svc.createRoom('host-uid', 'سالم');
    await svc.joinRoom('guest-uid', 'نورة', c);
    await svc.setReady('guest-uid', c, true);
    await svc.leaveRoom('guest-uid', c);
    expect(room(c)).toMatchObject({ ready: [], startAt: null, guestUid: null });
  });
});

describe('مؤقّت الدور والمحادثة الجاهزة', () => {
  it('المباراة تبدأ بموعد انتهاء بعد 15 ثانية في العرض العلني', async () => {
    const { matchId } = await table();
    expect(match(matchId).deadline).toBe(clock + 15_000);
  });
  it('لا يُقبل انتهاء الوقت قبل موعده، ويُقبل بعده فيمرّ الدور بلا سحب', async () => {
    const { matchId } = await table();
    const before = match(matchId);
    const other = before.players.find((p) => p !== before.turn)!;
    expect(await code(svc.timeoutTurn(other, matchId, before.version))).toBe('too-early');
    clock += 15_000;
    await svc.timeoutTurn(other, matchId, before.version);
    const after = match(matchId);
    expect(after.turn).toBe(other);
    expect(after.version).toBe(before.version + 1);
    expect(after.deckCount).toBe(before.deckCount); // لم يُسحب شيء
    expect(after.deadline).toBe(clock + 15_000);
    // إعادة الطلب بنفس النسخة (لاعب ثانٍ) مرفوضة
    expect(await code(svc.timeoutTurn(before.turn, matchId, before.version))).toBe('stale');
  });
  it('قرار حماية معلّق وانتهى وقته = بدون حماية', async () => {
    const { matchId } = await table();
    const sec = store.read<any>(`matchSecrets/${matchId}`);
    const me = sec.state.turn, other = sec.state.players.find((p: string) => p !== me);
    sec.state.hands[me] = [{ id: 'burn-1', kind: 'burn' }];
    sec.state.hands[other] = [{ id: 'shield-1', kind: 'shield' }];
    sec.state.boards[other][4] = { id: 'n5-1', kind: 'number', value: 5 };
    store.docs.set(`matchSecrets/${matchId}`, sec);
    await svc.playAction(me, matchId, { type: 'burn', slot: 4 }, sec.state.version);
    expect(match(matchId).pending?.defender).toBe(other);
    clock += 15_000;
    await svc.timeoutTurn(me, matchId, match(matchId).version);
    const after = match(matchId);
    expect(after.pending).toBeNull();
    expect(after.boards[other][4]).toBeNull(); // احترق لأن القرار انتهى بلا حماية
  });
  it('رسائل المحادثة: رقم من القائمة فقط، وفاصل ثانيتين، وتظهر كحدث', async () => {
    const { matchId } = await table();
    const u = match(matchId).players[0];
    expect(await code(Promise.resolve().then(() => svc.sendChat(u, matchId, 99)))).toBe('bad-phrase');
    expect(await code(Promise.resolve().then(() => svc.sendChat(u, matchId, 'مرحبا')))).toBe('bad-phrase');
    await svc.sendChat(u, matchId, 2);
    expect(await code(svc.sendChat(u, matchId, 1))).toBe('slow-down');
    clock += 2000;
    await svc.sendChat(u, matchId, 1);
    expect(await code(svc.sendChat('غريب', matchId, 1))).toBe('no-match');
    const evs = [...store.docs.entries()].filter(([k]) => k.startsWith(`matchEvents/${matchId}/`)).map(([, v]: any) => v).filter((e: any) => e.type === 'chat');
    expect(evs.map((e: any) => e.phrase)).toEqual([2, 1]);
    expect(match(matchId).version).toBe(1); // المحادثة لا تبدّل نسخة الطاولة
  });
});

describe('مدة المباراة 5 دقائق', () => {
  const bal = (u: string) => store.read<any>(`playerStats/${u}`)?.balance ?? 10_000;
  it('العرض العلني يحمل نهاية المباراة بعد 5 دقائق، والإنهاء المبكر مرفوض', async () => {
    const { matchId } = await table();
    expect(match(matchId).endsAt).toBe(clock + 300_000);
    const u = match(matchId).players[0];
    expect(await code(svc.endMatch(u, matchId))).toBe('too-early');
  });
  it('بعد 5 دقائق: الأقل خسارة يفوز ويُحتسب في الإحصاءات، ولا تُقبل الحركات', async () => {
    const { matchId } = await table();
    const sec = store.read<any>(`matchSecrets/${matchId}`);
    const [a, b] = sec.state.players;
    sec.state.boards[a][0] = { id: 'n1-1', kind: 'number', value: 1 };
    sec.state.boards[a][1] = { id: 'n2-1', kind: 'number', value: 2 };
    sec.state.boards[b][0] = { id: 'n1-2', kind: 'number', value: 1 };
    sec.state.stats[a].losses = 1; sec.state.stats[b].losses = 3;
    store.docs.set(`matchSecrets/${matchId}`, sec);
    clock += 300_000;
    expect(await code(svc.playAction(sec.state.turn, matchId, { type: 'draw' }, sec.state.version))).toBe('time-up');
    await svc.endMatch(b, matchId);
    const m = match(matchId);
    expect(m.status).toBe('finished');
    expect(m.result).toMatchObject({ winner: a, reason: 'time-up' });
    expect(m.endsAt).toBeNull();
    expect(store.read<any>(`playerStats/${a}`).wins).toBe(1);
    expect(await code(svc.endMatch(a, matchId))).toBe('finished');
  });
  it('تساوي الخسارة عند انتهاء الوقت = تعادل، والرهان يرجع لكل لاعب', async () => {
    const { code: c } = await svc.createRoom('host-uid', 'سالم', { stake: 1000 });
    await svc.joinRoom('guest-uid', 'نورة', c);
    await svc.setReady('host-uid', c, true); await svc.setReady('guest-uid', c, true);
    clock += 3000;
    const { matchId } = await svc.startMatch('host-uid', c) as { matchId: string };
    expect(bal('host-uid')).toBe(9000);
    clock += 300_000;
    await svc.endMatch('guest-uid', matchId);
    expect(match(matchId).result).toMatchObject({ winner: null, reason: 'time-up' });
    expect(bal('host-uid')).toBe(10_000); expect(bal('guest-uid')).toBe(10_000);
  });
});

describe('الرصيد والرهان', () => {
  const bal = (u: string) => store.read<any>(`playerStats/${u}`)?.balance ?? 10_000;
  async function stakeRoom(stake = 5000) {
    const { code: c } = await svc.createRoom('host-uid', 'سالم', { stake });
    await svc.joinRoom('guest-uid', 'نورة', c);
    await svc.setReady('host-uid', c, true); await svc.setReady('guest-uid', c, true);
    clock += 3000;
    return c;
  }
  it('يبدأ اللاعب بـ 10,000، ويُخصم الرهان من الاثنين عند البدء', async () => {
    const c = await stakeRoom();
    expect(bal('host-uid')).toBe(10_000);
    const { matchId } = await svc.startMatch('host-uid', c);
    expect(bal('host-uid')).toBe(5000);
    expect(bal('guest-uid')).toBe(5000);
    expect(store.read<any>(`matchSecrets/${matchId}`).stake).toBe(5000);
  });
  it('الفائز يأخذ الرهانين والمجموع ثابت، والإحصاءات لا تُمسح', async () => {
    const c = await stakeRoom(1000);
    const { matchId } = await svc.startMatch('host-uid', c);
    await playOut(matchId);
    const r = match(matchId).result!;
    const h = bal('host-uid'), g = bal('guest-uid');
    expect(h + g).toBe(20_000);
    if (r.winner) expect([h, g].sort((a, b) => a - b)).toEqual([9000, 11_000]);
    else expect([h, g]).toEqual([10_000, 10_000]);
    expect(store.read<any>('playerStats/host-uid').games).toBe(1);
  });
  it('مباراة بلا رهان لا تمس الرصيد', async () => {
    const { matchId } = await table();
    await playOut(matchId);
    expect(store.read<any>('playerStats/host-uid').balance).toBeUndefined();
    expect(bal('host-uid')).toBe(10_000);
  });
  it('رصيد ناقص: يُمنع من إنشاء الغرفة ومن دخولها', async () => {
    store.docs.set('playerStats/guest-uid', { balance: 3000 });
    store.docs.set('playerStats/poor-uid', { balance: 999 });
    expect(await code(svc.createRoom('poor-uid', 'فقير', { stake: 1000 }))).toBe('low-balance');
    const { code: c } = await svc.createRoom('host-uid', 'سالم', { stake: 5000 });
    expect(await code(svc.joinRoom('guest-uid', 'نورة', c))).toBe('low-balance');
    expect(room(c).guestUid).toBeNull();
  });
  it('نقص الرصيد بين الدخول والبدء يوقف المباراة بدل أن تبدأ بلا دفع', async () => {
    const c = await stakeRoom();
    store.docs.set('playerStats/guest-uid', { balance: 100 });
    expect(await svc.startMatch('host-uid', c)).toEqual({ matchId: null });
    expect(room(c)).toMatchObject({ status: 'waiting', ready: [], startAt: null, blocked: 'guest-uid' });
    expect(bal('host-uid')).toBe(10_000); // لم يُخصم شيء
  });
  it('المغادرة وسط المباراة: المغادر يخسر رهانه وخصمه يأخذ الرهانين', async () => {
    const c = await stakeRoom();
    await svc.startMatch('host-uid', c);
    await svc.leaveRoom('guest-uid', c);
    expect(bal('guest-uid')).toBe(5000);
    expect(bal('host-uid')).toBe(15_000);
    await svc.leaveRoom('guest-uid', c); // مرة ثانية: لا دفع مزدوج
    expect(bal('host-uid')).toBe(15_000);
  });
  it('إعادة اللعب تخصم رهاناً جديداً', async () => {
    const c = await stakeRoom(1000);
    const { matchId } = await svc.startMatch('host-uid', c);
    await playOut(matchId);
    await svc.rematch('host-uid', c); await svc.rematch('guest-uid', c);
    expect(bal('host-uid') + bal('guest-uid')).toBe(18_000); // رهانان جديدان محجوزان
  });
});

describe('أكواد الغرف (4 أرقام)', () => {
  it('الكود المحجوز لا يُعاد، والكود المنتهي يُعاد بعد ساعة', async () => {
    const fixed = new GameService({ store, now: () => clock, randomInt: () => 0, newId: () => `m-${++ids}` });
    const a = await fixed.createRoom('u1', 'أ');
    expect(a.code).toBe('0000');
    expect(await code(fixed.createRoom('u2', 'ب'))).toBe('busy');          // غرفة نشطة بنفس الكود
    await fixed.leaveRoom('u1', a.code);                                    // تُغلق
    expect(await code(fixed.createRoom('u2', 'ب'))).toBe('busy');          // مغلقة لكن لم تمر ساعة
    clock += 3_600_001;
    expect((await fixed.createRoom('u2', 'ب')).code).toBe('0000');        // أُعيد استخدامه
  });
  it('يقبل 4 أرقام ويرفض غيرها', async () => {
    expect(await code(Promise.resolve().then(() => svc.joinRoom('x', 'x', '12')))).toBe('bad-code');
    expect(await code(svc.joinRoom('x', 'x', '1234'))).toBe('no-room');
  });
});

describe('الغرف', () => {
  it('إنشاء ودخول وبدء', async () => {
    const { c, matchId } = await table();
    expect(c).toMatch(/^[0-9]{4}$/);
    expect(room(c)).toMatchObject({ status: 'playing', matchId, playerUids: ['host-uid', 'guest-uid'] });
    expect(match(matchId).deckCount).toBe(44);
  });
  it('الأخطاء: كود خاطئ، غرفة ممتلئة، بدء من غير المضيف، اسم فارغ', async () => {
    const { code: c } = await svc.createRoom('host-uid', 'سالم');
    expect(await code(svc.joinRoom('x', 'x', 'ZZZZZZ'))).toBe('no-room');
    expect(await code(svc.startMatch('host-uid', c))).toBe('not-ready');
    await svc.joinRoom('guest-uid', 'نورة', c.toLowerCase());
    expect(await code(svc.joinRoom('third', 'ثالث', c))).toBe('full');
    expect(await code(svc.startMatch('guest-uid', c))).toBe('not-ready'); // لم يجهز أحد
    expect(() => svc.createRoom('u', '   ')).toThrow();
  });
  it('الضيف يغادر قبل البدء فتعود الغرفة للانتظار', async () => {
    const { code: c } = await svc.createRoom('host-uid', 'سالم');
    await svc.joinRoom('guest-uid', 'نورة', c);
    await svc.leaveRoom('guest-uid', c);
    expect(room(c)).toMatchObject({ status: 'waiting', guestUid: null, playerUids: ['host-uid'] });
  });
  it('اللعب السريع يجمع لاعبين ويتجاهل غرفة مهجورة', async () => {
    const a = await svc.quickMatch('a-uid', 'أ');
    expect((await svc.quickMatch('b-uid', 'ب')).code).toBe(a.code);
    const c = await svc.quickMatch('c-uid', 'ج');
    expect(c.code).not.toBe(a.code);
    clock += 60_000;
    expect((await svc.quickMatch('d-uid', 'د')).code).not.toBe(c.code);
  });
});

describe('الحركات على الخادم', () => {
  it('ترفض خارج الدور والغريب والنسخة القديمة والمعرّف الملوث', async () => {
    const { matchId } = await table();
    const m = match(matchId);
    const other = m.players.find((p) => p !== m.turn)!;
    const draw = { type: 'draw' };
    expect(await code(svc.playAction(other, matchId, draw, 1))).toBe('not-your-turn');
    expect(await code(svc.playAction('stranger', matchId, draw, 1))).toBe('no-match');
    expect(await code(svc.playAction(m.turn, matchId, draw, 0))).toBe('stale');
    expect(() => svc.playAction(m.turn, 'a/b/c', draw, 1)).toThrow();
  });
  it('نقرتان متزامنتان تنفذان سحبة واحدة', async () => {
    const { matchId } = await table();
    const m = match(matchId);
    const results = await Promise.allSettled([1, 2].map(() => svc.playAction(m.turn, matchId, { type: 'draw' }, 1)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(match(matchId).deckCount).toBe(43);
  });
  it('لا يقبل من العميل قيماً مزورة', async () => {
    const { matchId } = await table();
    const m = match(matchId);
    await svc.playAction(m.turn, matchId, { type: 'draw', card: 'joker-1', losses: -50, board: [] }, 1);
    expect(match(matchId).stats[m.turn].losses).toBe(0);
    expect(match(matchId).deckCount).toBe(43);
  });
  it('الوثائق العلنية لا تكشف ترتيب الرزمة ولا الأيدي', async () => {
    const { matchId } = await table();
    for (let i = 0; i < 20; i++) {
      const m = match(matchId);
      if (m.status !== 'playing') break;
      await svc.playAction(m.pending?.defender ?? m.turn, matchId,
        m.pending ? { type: 'shield', use: false } : { type: 'draw' }, m.version);
      const secret = store.read<{ state: { deck: { id: string }[]; hands: Record<string, { id: string }[]> } }>(`matchSecrets/${matchId}`);
      const hidden = [...secret.state.deck, ...Object.values(secret.state.hands).flat()].map((c) => c.id);
      const visible = [...store.docs]
        .filter(([p]) => !p.startsWith('matchSecrets') && !p.includes('/hands/'))
        .map(([, d]) => JSON.stringify(d)).join();
      for (const id of hidden) expect(visible).not.toContain(`"${id}"`);
    }
  });
  it('مباراة كاملة ثم إحصاءات ثم إعادة لعب بموافقة الطرفين', async () => {
    const { c, matchId } = await table();
    await playOut(matchId);
    expect(room(c).status).toBe('finished');
    expect(store.read<{ games: number }>('playerStats/host-uid').games).toBe(1);
    expect((await svc.rematch('host-uid', c)).matchId).toBeNull();
    const next = await svc.rematch('guest-uid', c);
    expect(next.matchId).not.toBe(matchId);
    expect(match(next.matchId!)).toMatchObject({ status: 'playing', deckCount: 44 });
  });
  it('المغادرة أثناء اللعب: بلا فائز ولا إحصاءات', async () => {
    const { c, matchId } = await table();
    await svc.leaveRoom('guest-uid', c);
    expect(match(matchId).result).toMatchObject({ winner: null, reason: 'abandoned' });
    expect(room(c).status).toBe('closed');
    expect(store.read('playerStats/host-uid')).toBeUndefined();
  });
});

describe('التدريب ضد الذكاء الاصطناعي ومستوى XP', () => {
  const stats = (uid: string) => store.read<Record<string, any>>(`playerStats/${uid}`);

  async function aiTable(uid = 'solo-uid') {
    const { code: c, matchId } = await svc.startAiMatch(uid, 'سالم', 2);
    return { c, matchId: matchId! };
  }
  /** يلعب المباراة للنهاية: اللاعب يسحب ويستخدم الحماية، والخصم الآلي يتحرك من الخادم بعد مهلته. */
  async function playVsAi(matchId: string, uid: string) {
    for (let guard = 0; match(matchId).status === 'playing' && guard < 400; guard++) {
      const m = match(matchId);
      const aiTurn = m.pending ? m.pending.defender === AI_UID : m.turn === AI_UID;
      if (aiTurn) { clock += 3000; await svc.aiMove(uid, matchId, m.version); }
      else if (m.pending) await svc.playAction(uid, matchId, { type: 'shield', use: true }, m.version);
      else await svc.playAction(uid, matchId, { type: 'draw' }, m.version);
    }
  }

  it('مباراة تدريب: غرفة بالخصم الآلي بلا رهان، وتبدأ فوراً ولا تمس الرصيد', async () => {
    const { c, matchId } = await aiTable();
    expect(room(c)).toMatchObject({ ai: { tier: 0 }, status: 'playing', matchId, playerUids: ['solo-uid', AI_UID] });
    expect(room(c).stake).toBeUndefined();
    expect(match(matchId).players).toContain(AI_UID);
    expect(stats('solo-uid')?.balance).toBeUndefined();
  });

  it('الخادم يفرض موعد حركة الخصم الآلي ودوره ونوع المباراة', async () => {
    const { matchId } = await aiTable();
    const m = match(matchId);
    if (m.turn !== AI_UID) {
      expect(await code(svc.aiMove('solo-uid', matchId, m.version))).toBe('not-ai-turn');
      await svc.playAction('solo-uid', matchId, { type: 'draw' }, m.version);
    }
    const m2 = match(matchId);
    if (m2.status === 'playing' && m2.turn === AI_UID) {
      expect(await code(svc.aiMove('solo-uid', matchId, m2.version))).toBe('too-early');
      expect(await code(svc.aiMove('غريب', matchId, m2.version))).toBe('no-match');
      expect(await code(svc.aiMove('solo-uid', matchId, m2.version + 5))).toBe('stale');
      clock += 3000;
      await svc.aiMove('solo-uid', matchId, m2.version);
      expect(match(matchId).version).toBe(m2.version + 1);
    }
    // مباراة بين لاعبين حقيقيين ليست مباراة آلية
    const real = await table();
    expect(await code(svc.aiMove('host-uid', real.matchId, match(real.matchId).version))).toBe('not-ai');
  });

  it('انتهاء الوقت في دور الخصم الآلي يجعله يلعب حركته، لا يتخطّى دوره', async () => {
    const { matchId } = await aiTable();
    let m = match(matchId);
    if (m.turn !== AI_UID) { await svc.playAction('solo-uid', matchId, { type: 'draw' }, m.version); m = match(matchId); }
    if (m.status !== 'playing' || m.turn !== AI_UID || m.pending) return;
    const deckBefore = m.deckCount;
    clock += 16_000; // اللاعب لم يطلب aiMove وانتظر حتى انتهى وقت الدور
    await svc.timeoutTurn('solo-uid', matchId, m.version);
    const events = [...store.docs.entries()]
      .filter(([k]) => k.startsWith(`matchEvents/${matchId}/`))
      .map(([, v]) => v as { type: string; by?: string });
    expect(events.some((e) => e.type === 'timeout' && e.by === AI_UID)).toBe(false);
    const after = match(matchId);
    expect(after.version).toBe(m.version + 1);
    // الخصم الآلي سحب ورقة أو لعب بطاقة خاصة؛ في الحالتين لم يُتخطَّ
    expect(after.deckCount < deckBefore || events.some((e) => ['joker', 'burn-attempt', 'killer'].includes(e.type))).toBe(true);
  });

  it('لا يمكن الفوز على الخصم الآلي بترك وقته ينتهي (30 مباراة)', async () => {
    let aiTimeouts = 0;
    for (let i = 0; i < 30; i++) {
      const uid = `cheat-${i}`;
      const { matchId } = await aiTable(uid);
      for (let guard = 0; match(matchId).status === 'playing' && guard < 400; guard++) {
        const m = match(matchId);
        if (m.endsAt != null && clock + 16_000 >= m.endsAt) { clock = m.endsAt; await svc.endMatch(uid, matchId); break; }
        const aiTurn = m.pending ? m.pending.defender === AI_UID : m.turn === AI_UID;
        if (aiTurn) { clock += 16_000; await svc.timeoutTurn(uid, matchId, m.version); }
        else if (m.pending) await svc.playAction(uid, matchId, { type: 'shield', use: true }, m.version);
        else await svc.playAction(uid, matchId, { type: 'draw' }, m.version);
      }
      aiTimeouts += [...store.docs.entries()]
        .filter(([k]) => k.startsWith(`matchEvents/${matchId}/`))
        .filter(([, v]) => (v as { type: string; by?: string }).type === 'timeout' && (v as { by?: string }).by === AI_UID).length;
    }
    expect(aiTimeouts).toBe(0);
  });

  it('الخصم الآلي لا يلعب حركة غير صالحة أبداً (30 مباراة كاملة)، واللاعب لا يلعب بدوره', async () => {
    for (let i = 0; i < 30; i++) {
      const uid = `solo-${i}`;
      const { matchId } = await aiTable(uid);
      await playVsAi(matchId, uid);
      expect(match(matchId).status).toBe('finished');
    }
  });

  it('XP: يُمنح بعد المباراة فقط، ولا يمس الرصيد ولا إحصاءات اللاعبين ولا التحدي اليومي', async () => {
    const { matchId } = await aiTable();
    await playVsAi(matchId, 'solo-uid');
    const w = match(matchId).result!.winner;
    const gain = xpAward(w === null ? 'draw' : w === 'solo-uid' ? 'win' : 'loss', 0);
    expect(stats('solo-uid')).toMatchObject({ xp: gain, aiGames: 1, aiWins: w === 'solo-uid' ? 1 : 0 });
    expect(stats('solo-uid')?.balance).toBeUndefined();
    expect(stats('solo-uid')?.games).toBeUndefined();
    expect(stats('solo-uid')?.daily).toBeUndefined();
  });

  it('إعادة اللعب ضد الآلي تبدأ فوراً بمباراة جديدة، والصعوبة تتبع مستوى اللاعب', async () => {
    const { c, matchId } = await aiTable();
    await playVsAi(matchId, 'solo-uid');
    store.docs.set('playerStats/solo-uid', { ...stats('solo-uid'), xp: xpToReach(6) }); // مستوى 6
    const again = await svc.rematch('solo-uid', c);
    expect(again.matchId).not.toBe(matchId);
    expect(room(c)).toMatchObject({ status: 'playing', ai: { tier: 2 } });
  });

  it('الخروج من مباراة التدريب لا يمنح XP', async () => {
    const { c, matchId } = await aiTable();
    await svc.leaveRoom('solo-uid', c);
    expect(match(matchId).result?.reason).toBe('abandoned');
    expect(stats('solo-uid')?.xp).toBeUndefined();
  });

  it('منحنى المستويات: المستوى n يحتاج 100×n، والصعوبة 1–2 سهل و3–5 متوسط و6+ صعب', () => {
    expect([0, 99, 100, 299, 300, 599, 600].map(levelOf)).toEqual([1, 1, 2, 2, 3, 3, 4]);
    expect(levelProgress(150)).toEqual({ level: 2, into: 50, need: 200 });
    expect([1, 2, 3, 5, 6, 12].map((l) => aiTierOf(l))).toEqual([0, 0, 1, 1, 2, 2]);
    expect([xpAward('win', 0), xpAward('draw', 0), xpAward('loss', 0)]).toEqual([100, 40, 20]);
    expect(xpAward('win', 1)).toBe(125);
    expect(xpAward('win', 2)).toBe(150);
  });
});
