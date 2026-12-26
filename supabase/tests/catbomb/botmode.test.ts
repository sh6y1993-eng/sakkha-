/** اللعب ضد البوت: الصعوبة من الخبرة، لعب البوت من الخادم بقواعد المحرك، الخبرة المخفّضة والسقف اليومي، العزل. */
import { beforeEach, describe, expect, it } from 'vitest';
import { createMatch } from '../../functions/_shared/catbomb/engine.ts';
import { chooseBotAction } from '../../functions/_shared/catbomb/bot.ts';
import { BOT_NAMES, botLevelOf, isBotUid, levelForXp, makeBotUid, stepBots } from '../../functions/_shared/catbomb/bot.ts';
import { BOT_XP_DAILY_CAP, BOT_XP_WINDOW_MS } from '../../functions/_shared/catbomb/constants.ts';
import { dispatch } from '../../functions/_shared/catbomb/api.ts';
import { CbPlayService } from '../../functions/_shared/catbomb/play.ts';
import { CbRoomService } from '../../functions/_shared/catbomb/rooms.ts';
import type { CbRoom } from '../../functions/_shared/catbomb/rooms.ts';
import { MemoryCbStore } from '../../functions/_shared/catbomb/store.ts';
import type { CbError, CbState } from '../../functions/_shared/catbomb/types.ts';
import type { PublicView } from '../../functions/_shared/catbomb/view.ts';
import { seeded } from './helpers.ts';

const H = 'aaaaaaaa-0000-4000-8000-000000000001';
let store: MemoryCbStore;
let rooms: CbRoomService;
let play: CbPlayService;
let clock: number;
let ids: number;
let rnd: { int(n: number): number };

function setup(seed: number) {
  store = new MemoryCbStore();
  clock = 50_000_000; ids = 0; rnd = seeded(seed);
  rooms = new CbRoomService({ store, now: () => clock, randomInt: (n) => rnd.int(n), newId: () => `m${String(++ids).padStart(6, '0')}`, noSweep: true });
  play = new CbPlayService(rooms);
}
beforeEach(() => setup(11));

const room = (c: string) => store.read<CbRoom>(`cbRooms/${c}`)!;
const view = (id: string) => store.read<{ view: PublicView }>(`cbViews/${id}`)!.view;
const state = (id: string) => store.read<{ state: CbState }>(`cbMatches/${id}`)!.state;
const botOf = (code: string) => room(code).playerUids.find(isBotUid)!;
const giveXp = (xp: number, at = clock, matchId = `old-${Math.random()}`) =>
  store.run(async (tx) => { tx.set(`cbXp/${matchId}/${H}`, { code: 'X', matchNo: 1, xp, result: 'win', withdrew: false, at }); });
const err = async (p: Promise<unknown>): Promise<string> => p.then(() => 'no-error', (e: CbError) => e.code);

/** يبدأ مباراة ضد البوت ويعيد (الرمز، رقم المباراة). */
async function startSolo(): Promise<{ code: string; id: string; level: string }> {
  const { code, level } = await rooms.createBotRoom(H, 'لاعب');
  await rooms.setReady(H, code, true);
  clock += 3000;
  const { matchId } = await rooms.startMatch(H, code);
  return { code, id: matchId, level };
}

/** لاعب بسيط: يسحب فقط ويعيد القنبلة في الموضع 1. يتقدم الزمن ثانية ثم يستدعي tick. */
async function playOut(code: string, id: string, maxSteps = 800): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    clock += 1100;
    const v = view(id);
    if (v.phase === 'ended') return;
    if (v.phase === 'reinsert' && v.reinsert?.uid === H) await play.act(H, code, { type: 'reinsert', position: 1 });
    else if (v.phase === 'turn' && v.turn?.uid === H) await play.act(H, code, { type: 'draw' });
    else await play.tick(H, code);
  }
  throw new Error('المباراة لم تنتهِ');
}

describe('مستويات البوت من الخبرة', () => {
  it('الحدود: أقل من 100 سهل، 100 إلى 499 متوسط، 500 فأكثر صعب', () => {
    expect([0, 99, 100, 499, 500, 5000].map(levelForXp)).toEqual(['easy', 'easy', 'medium', 'medium', 'hard', 'hard']);
  });
  it('معرّف البوت يحمل مستواه ويصلح UUID، ويختلف من غرفة لأخرى', () => {
    const a = makeBotUid('hard', rnd); const b = makeBotUid('hard', rnd);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
    expect([botLevelOf(a), botLevelOf(makeBotUid('easy', rnd)), botLevelOf(makeBotUid('medium', rnd))]).toEqual(['hard', 'easy', 'medium']);
    expect(isBotUid(H)).toBe(false);
  });
  it('الغرفة تأخذ مستواها من مجموع خبرة اللاعب في الجدول', async () => {
    for (const [xp, level] of [[0, 'easy'], [99, 'easy'], [100, 'medium'], [499, 'medium'], [500, 'hard']] as const) {
      setup(1);
      if (xp) await giveXp(xp);
      const r = await rooms.createBotRoom(H, 'لاعب');
      expect(r.level).toBe(level);
      expect(botLevelOf(botOf(r.code))).toBe(level);
      expect(room(r.code).names[botOf(r.code)]).toBe(BOT_NAMES[level]);
    }
  });
});

describe('الغرفة ضد البوت', () => {
  it('لاعب وبوت جاهز، العرض يعلن solo ومستوى البوت، ولا ينضم أحد', async () => {
    const { code } = await rooms.createBotRoom(H, 'لاعب');
    const v = await rooms.getRoomView(H, code);
    expect(v.solo).toBe(true);
    expect(v.players.map((p) => p.bot)).toEqual([null, 'easy']);
    expect(v.players[1].ready).toBe(true);
    expect(await err(rooms.joinRoom('bbbbbbbb-0000-4000-8000-000000000002', 'غريب', code))).toBe('room-full');
  });
  it('جاهزيتي وحدها تكفي لبدء العدّ ثم المباراة', async () => {
    const { code } = await rooms.createBotRoom(H, 'لاعب');
    expect((await rooms.setReady(H, code, true)).startAt).not.toBeNull();
    clock += 3000;
    const { matchId } = await rooms.startMatch(H, code);
    expect(matchId.startsWith('bot-')).toBe(true);
    expect(view(matchId).players).toHaveLength(2);
  });
  it('مغادرتي تغلق الغرفة وتحرّر مؤشر البوت، وأقدر أنشئ غيرها', async () => {
    const { code } = await rooms.createBotRoom(H, 'لاعب');
    const bot = botOf(code);
    expect((await rooms.leaveRoom(H, code)).closed).toBe(true);
    expect(room(code).status).toBe('closed');
    expect(store.read(`cbUser/${bot}`)).toBeUndefined();
    expect(store.read(`cbUser/${H}`)).toBeUndefined();
    expect((await rooms.createBotRoom(H, 'لاعب')).code).toBeTruthy();
  });
  it('لا غرفتين لنفس اللاعب', async () => {
    await rooms.createBotRoom(H, 'لاعب');
    expect(await err(rooms.createBotRoom(H, 'لاعب'))).toBe('in-other-room');
  });
  it('الموزّع يقبل createBotRoom ويعيد الرمز والمستوى', async () => {
    const r = await dispatch({ rooms, play }, H, { name: 'createBotRoom', data: { name: 'لاعب', avatar: 3 } });
    expect(r.status).toBe(200);
    expect((r.body as { data: { code: string; level: string } }).data.level).toBe('easy');
  });
});

describe('اللعب', () => {
  it('البوت لا يلعب قبل زمن «تفكيره» ثم يلعب بعده، ولا يلعب في دور غيره', () => {
    const bot = makeBotUid('easy', rnd);
    const { state } = createMatch([H, bot], rnd, 1000);
    const botSeat = state.players.find((p) => p.uid === bot)!.seat;
    state.turn = { seat: botSeat, owed: 1 };
    state.clock = { remainingMs: 25_000, runningSince: 1000, floorUsed: false };
    expect(stepBots(state, 1000 + 500, rnd)).toBeNull(); // أقل من ثانية: لم يفكر بعد
    const r = stepBots(state, 1000 + 4000, rnd)!;
    expect(r.events.some((e) => (e as { uid?: string }).uid === bot)).toBe(true);
    // دوري أنا: البوت لا يتحرك مهما طال الوقت
    state.turn = { seat: 1 - botSeat, owed: 1 };
    expect(stepBots(state, 1000 + 60_000, rnd)).toBeNull();
  });

  it('مباريات كاملة لكل مستوى تنتهي بلا خطأ ولا خرق للثوابت، وخبرتي مخفّضة والبوت بلا خبرة', async () => {
    for (const [xp, level] of [[0, 'easy'], [100, 'medium'], [500, 'hard']] as const) {
      for (let seed = 1; seed <= 12; seed++) {
        setup(seed * 31);
        if (xp) await giveXp(xp);
        const { code, id } = await startSolo();
        expect(botLevelOf(botOf(code))).toBe(level);
        await playOut(code, id);
        const res = view(id).result!;
        expect(res.status).toBe('won');
        const xpRows = [...store.docs].filter(([k]) => k.startsWith(`cbXp/${id}/`));
        expect(xpRows.map(([k]) => k.split('/')[2])).toEqual([H]); // صف لي أنا فقط، لا للبوت
        const mine = res.outcomes[H];
        expect(mine.xp).toBe(mine.result === 'win' ? 10 : 2);
        expect(res.outcomes[botOf(code)].xp).toBe(0);
      }
    }
  });

  it('السقف اليومي: يُقتطع ما يزيد، وما مضى عليه أكثر من 24 ساعة لا يُحسب', async () => {
    setup(5);
    await giveXp(45, clock - 1000, 'bot-previous'); // مباراة بوت قبل لحظات
    await giveXp(500, clock - BOT_XP_WINDOW_MS - 5000, 'bot-ancient'); // قديمة: خارج النافذة (لكنها تدخل مستوى الصعوبة)
    const { code, id } = await startSolo();
    await playOut(code, id);
    expect(view(id).result!.outcomes[H].xp).toBe(Math.min(view(id).result!.outcomes[H].result === 'win' ? 10 : 2, BOT_XP_DAILY_CAP - 45));
    // وصل السقف: مباراة ثانية بلا خبرة
    const used = await store.run(async (tx) => (await tx.get<{ bot: number }>(`cbXpTotal/${H}/${clock - BOT_XP_WINDOW_MS}`))!.bot);
    expect(used).toBeLessThanOrEqual(BOT_XP_DAILY_CAP);
  });

  it('خبرة مباراة بين بشر لا تتأثر (20 للفائز و5 للمكمل)', async () => {
    setup(3);
    const B = 'bbbbbbbb-0000-4000-8000-000000000002';
    const { code } = await rooms.createRoom(H, 'أ');
    await rooms.joinRoom(B, 'ب', code);
    await rooms.setReady(H, code, true); await rooms.setReady(B, code, true);
    clock += 3000;
    const { matchId } = await rooms.startMatch(H, code);
    expect(matchId.startsWith('bot-')).toBe(false);
    for (let i = 0; i < 800 && view(matchId).phase !== 'ended'; i++) {
      clock += 200;
      const v = view(matchId);
      const who = v.phase === 'reinsert' ? v.reinsert!.uid : v.turn!.uid;
      if (v.phase === 'reinsert') await play.act(who, code, { type: 'reinsert', position: 1 });
      else if (v.phase === 'turn') await play.act(who, code, { type: 'draw' });
      else await play.tick(H, code);
    }
    const o = Object.values(view(matchId).result!.outcomes).map((x) => x.xp).sort((a, b) => a - b);
    expect(o).toEqual([5, 20]);
  });

  it('الإعادة: البوت يقبلها تلقائياً، وتبدأ بمجرد طلبي', async () => {
    const { code, id } = await startSolo();
    await playOut(code, id);
    const r = await rooms.requestRematch(H, code, true);
    expect(r.started).toBe(true);
    expect(r.matchId!.startsWith('bot-')).toBe(true);
    expect(room(code).matchNo).toBe(2);
  });

  it('غياب اللاعب لا يلغي المباراة بحجة «انقطع الجميع»: البوت حاضر دائماً', async () => {
    const { code, id } = await startSolo();
    clock += 200_000; // أكثر من 12 + 60 ث بلا أي نبضة
    await play.heartbeat(H, code);
    expect(view(id).phase).not.toBe('ended');
    expect(state(id).result).toBeNull();
  });
});

describe('الصعوبة تُحدث فرقاً', () => {
  it('البوت الصعب يفوز على لاعب «يسحب فقط» أكثر من السهل بفارق واضح', async () => {
    const wins: Record<string, number> = { easy: 0, hard: 0 };
    const N = 80;
    for (const [xp, level] of [[0, 'easy'], [500, 'hard']] as const) {
      for (let seed = 1; seed <= N; seed++) {
        setup(seed * 977 + 13);
        if (xp) await giveXp(xp);
        const { code, id } = await startSolo();
        await playOut(code, id);
        if (view(id).result!.winner === botOf(code)) wins[level]++;
      }
    }
    // سهل ≈ ندّ (يسحب مثلي)، والصعب يتفادى القنابل بالبطاقات
    expect(wins.hard).toBeGreaterThan(wins.easy + N * 0.1);
  }, 120_000);
});

describe('النزاهة: البوت لا يرى الأسرار', () => {
  it('قراره لا يتغير إن بدّلنا محتوى يد الخصم وترتيب الرزمة (بلا لمحة)', () => {
    for (const level of ['medium', 'hard'] as const) {
      let compared = 0;
      for (let seed = 1; seed <= 60; seed++) {
        const r = seeded(seed * 17);
        const bot = makeBotUid(level, r);
        const { state } = createMatch([H, bot], r, 1000);
        const me = state.players.find((p) => p.uid === bot)!;
        const foe = state.players.find((p) => p.uid === H)!;
        me.peek = null;
        state.turn = { seat: me.seat, owed: 1 };
        state.clock = { remainingMs: 25_000, runningSince: 1000, floorUsed: false };
        const twin = structuredClone(state);
        const f2 = twin.players.find((p) => p.uid === H)!;
        f2.hand = [...foe.hand].reverse().map((c, i) => (i % 2 ? c : (foe.hand[(i + 3) % foe.hand.length]))); // نفس العدد، محتوى مختلف
        twin.deck = [...twin.deck].reverse(); // ترتيب مختلف
        const a = chooseBotAction(state, bot, level, seeded(seed));
        const b = chooseBotAction(twin, bot, level, seeded(seed));
        expect(b).toEqual(a);
        compared++;
      }
      expect(compared).toBe(60);
    }
  });
});
