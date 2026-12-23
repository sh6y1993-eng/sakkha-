/**
 * القرار المعتمد لمهلة الانقطاع (قنبلة القط) مثبَّتاً بالمللي ثانية، بساعة يدوية حتمية (لا انتظار حقيقي ولا عشوائية زمنية):
 *  1) نبضة كل 6000 م.ث.   2) منقطع إذا تجاوز الزمن منذ آخر ظهور 12000 م.ث. (أكبر تماماً، لا يساوي)
 *  3) مهلة العودة 10000 م.ث. تبدأ من offlineSince = لحظة اكتشاف الخادم، لا من آخر نبضة
 *  4) العودة خلال المهلة تلغيها   5) بعد انتهائها تُطبَّق قواعد المهلة المعتمدة (سحب تلقائي ثم انسحاب بعد مهلتين متتاليتين).
 * الاكتشاف كسول: لا مؤقتات خلفية، يجري عند أول طلب من لاعب متصل (نبضة أو حركة أو tick).
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CONSECUTIVE_TIMEOUTS_TO_WITHDRAW, HEARTBEAT_MS, RECONNECT_GRACE_MS, SILENT_AFTER_MS, TURN_MS, VOID_ALL_OFFLINE_MS,
} from '../../functions/_shared/catbomb/constants.ts';
import { CbPlayService } from '../../functions/_shared/catbomb/play.ts';
import { CbRoomService } from '../../functions/_shared/catbomb/rooms.ts';
import { MemoryCbStore } from '../../functions/_shared/catbomb/store.ts';
import type { CbEvent, CbState } from '../../functions/_shared/catbomb/types.ts';
import { seeded } from './helpers.ts';

let store: MemoryCbStore; let rooms: CbRoomService; let play: CbPlayService; let clock: number; let n: number;
const [A, B, C] = ['user-a', 'user-b', 'user-c'];
let code: string; let id: string; let T0: number;
type Doc = { code: string; state: CbState; createdAt: number };

beforeEach(async () => {
  store = new MemoryCbStore(); clock = 9_000_000; n = 0;
  const r = seeded(99);
  rooms = new CbRoomService({ store, now: () => clock, randomInt: (k) => r.int(k), newId: () => `m${++n}` });
  play = new CbPlayService(rooms);
  ({ code } = await rooms.createRoom(A, 'أ'));
  await rooms.joinRoom(B, 'ب', code); await rooms.joinRoom(C, 'ج', code);
  for (const u of [A, B, C]) await rooms.setReady(u, code, true);
  clock += 3000;
  ({ matchId: id } = await rooms.startMatch(A, code));
  T0 = clock;
  await setTurn(C); // C صاحب الدور، ومؤقت دوره يبدأ عند T0
});

const state = () => store.read<Doc>(`cbMatches/${id}`)!.state;
const pl = (u: string) => state().players.find((p) => p.uid === u)!;
async function setTurn(u: string): Promise<void> {
  await store.run(async (tx) => {
    const m = await tx.get<Doc>(`cbMatches/${id}`);
    m!.state.turn = { seat: m!.state.players.find((p) => p.uid === u)!.seat, owed: 1 };
    m!.state.clock = { remainingMs: TURN_MS, runningSince: clock, floorUsed: false };
    tx.set(`cbMatches/${id}`, m!);
  });
}
const at = (dt: number) => { clock = T0 + dt; };
const beat = async (...us: string[]) => { for (const u of us) await play.heartbeat(u, code); };
const timeoutsOf = (ev: CbEvent[], u: string) => ev.filter((e) => e.t === 'timeout' && e.uid === u).length;

describe('القرار 1: النبضة كل 6000 م.ث.', () => {
  it('الثوابت: النبضة 6000، حدّ الصمت 12000 (نبضتان)، مهلة العودة 10000', () => {
    expect(HEARTBEAT_MS).toBe(6000);
    expect(SILENT_AFTER_MS).toBe(12000);
    expect(RECONNECT_GRACE_MS).toBe(10000);
    expect(VOID_ALL_OFFLINE_MS).toBe(60000);
  });
  it('العميل يرسل النبضة بمؤقت دوري قيمته HEARTBEAT_MS (فحص نصّي للمصدر، لا تشغيل للواجهة)', () => {
    const src = readFileSync(new URL('../../../web/src/catbomb/useCatBomb.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/call\('heartbeat', \{ code \}\)/);
    expect(src).toMatch(/setInterval\(beat, HEARTBEAT_MS\)/);
    expect(src).toMatch(/import \{ HEARTBEAT_MS \} from/);
  });
  it('لاعب ينبض كل 6000 بالضبط لمدة 5 دقائق لا يُعدّ منقطعاً أبداً', async () => {
    for (let t = 6000; t <= 300_000; t += 6000) {
      at(t); await beat(C, A, B);
      expect(pl(C).offlineSince).toBeNull();
      if (state().phase === 'turn') await play.act(state().players[state().turn.seat].uid, code, { type: 'draw' }).catch(() => {});
    }
    expect(pl(C).offlineSince).toBeNull();
  });
});

describe('القرار 2: الاكتشاف بعد تجاوز 12000 م.ث. لا عند 12000', () => {
  beforeEach(async () => { at(6000); await beat(A, B); });
  it('عند 12000 بالضبط من آخر ظهور: ليس منقطعاً', async () => {
    at(12_000); await beat(A, B); await play.tick(A, code);
    expect(pl(C).offlineSince).toBeNull();
  });
  it('عند 12001: منقطع، وoffineSince = لحظة الاكتشاف بالضبط', async () => {
    at(12_000); await beat(A, B);
    at(12_001); await beat(A);
    expect(pl(C).offlineSince).toBe(T0 + 12_001);
    expect(pl(B).offlineSince).toBeNull(); // نبض قبل 1 م.ث.
  });
  it('الاكتشاف كسول: لا يُسجَّل شيء ما لم يصل طلب من متصل، ويُحسب من لحظة أول طلب لا من 12001', async () => {
    at(17_000);
    expect(pl(C).offlineSince).toBeNull(); // لا طلب بعد
    await beat(A);
    expect(pl(C).offlineSince).toBe(T0 + 17_000);
  });
  it('الاكتشاف لا يتكرر ولا يغيّر offlineSince', async () => {
    at(12_001); await beat(A);
    at(15_000); await beat(A, B);
    expect(pl(C).offlineSince).toBe(T0 + 12_001);
  });
});

describe('القرار 3 و5: مهلة العودة 10000 من offlineSince ثم قواعد المهلة', () => {
  it('صاحب الدور: لا مهلة عند 22000 (عدٌّ من آخر نبضة خاطئ)، تُنفَّذ عند offlineSince + 10000 بالضبط', async () => {
    at(6000); await beat(A, B);
    at(12_000); await beat(A, B);
    at(17_000); await beat(A, B); // الاكتشاف عند 17000
    expect(pl(C).offlineSince).toBe(T0 + 17_000);
    at(22_500);
    expect(timeoutsOf((await play.tick(A, code)).events, C)).toBe(0); // لو عُدّ من 12000 لانتهت عند 22000
    await beat(A, B);
    at(24_999); await beat(A, B);
    expect(timeoutsOf((await play.tick(A, code)).events, C)).toBe(0);
    // 17000 + 10000 = 27000 لكن مؤقت الدور (25000) أبكر فيحسم عنده
    at(25_000);
    expect(timeoutsOf((await play.tick(A, code)).events, C)).toBe(1);
  });
  it('صاحب الدور الذي اكتُشف انقطاعه مبكراً: انتهاء المهلة عند 12001+10000 = 22001 بالضبط (قبل مؤقت الدور 25000)', async () => {
    at(6000); await beat(A, B);
    at(12_000); await beat(A, B);
    at(12_001); await beat(A);
    expect(pl(C).offlineSince).toBe(T0 + 12_001);
    at(22_000); await beat(A, B);
    expect(timeoutsOf((await play.tick(A, code)).events, C)).toBe(0);
    at(22_001);
    const r = await play.tick(A, code);
    expect(timeoutsOf(r.events, C)).toBe(1);
    expect(pl(C).timeouts).toBe(1);
    expect(pl(C).status).toBe('alive'); // مهلة واحدة لا تنسحب
    expect(state().players[state().turn.seat].uid).not.toBe(C); // مرّ الدور (سُحبت له بطاقة تلقائياً)
  });
  it('الانقطاع وهو ليس صاحب الدور: لا شيء يحدث له حتى يصله الدور، ثم 10000 من بداية دوره', async () => {
    await setTurn(A);
    at(6000); await beat(A, B);
    at(12_001); await beat(A, B);
    expect(pl(C).offlineSince).toBe(T0 + 12_001);
    at(20_000); await beat(A, B);
    expect(state().turn.seat).toBe(pl(A).seat);
    expect(pl(C).status).toBe('alive'); expect(pl(C).timeouts).toBe(0);
    // يصله الدور عند 30000؛ مهلته من بداية دوره (offlineSince أقدم) = 40000
    await setTurn(B); at(30_000); await beat(A, B);
    await store.run(async (tx) => { const m = await tx.get<Doc>(`cbMatches/${id}`); m!.state.turn = { seat: pl(C).seat, owed: 1 }; m!.state.clock = { remainingMs: TURN_MS, runningSince: clock, floorUsed: false }; tx.set(`cbMatches/${id}`, m!); });
    at(39_999); await beat(A, B);
    expect(timeoutsOf((await play.tick(A, code)).events, C)).toBe(0);
    at(40_000);
    expect(timeoutsOf((await play.tick(A, code)).events, C)).toBe(1);
  });
  it('بعد انتهاء المهلة دون عودة: مهلة ثانية متتالية تعني انسحاباً تلقائياً (القاعدة المعتمدة)', async () => {
    expect(CONSECUTIVE_TIMEOUTS_TO_WITHDRAW).toBe(2);
    at(6000); await beat(A, B); at(12_000); await beat(A, B); at(12_001); await beat(A);
    at(22_001); expect(timeoutsOf((await play.tick(A, code)).events, C)).toBe(1);
    // يعود الدور إليه وهو ما زال منقطعاً: مهلته من بداية دوره الجديد
    await setTurn(C); const t1 = clock - T0;
    at(t1 + 9_999); await beat(A, B);
    expect((await play.tick(A, code)).events.some((e) => e.t === 'withdrew')).toBe(false);
    at(t1 + 10_000);
    const r = await play.tick(A, code);
    expect(r.events.some((e) => e.t === 'withdrew' && e.uid === C && e.kind === 'auto')).toBe(true);
    expect(pl(C).status).toBe('withdrawn');
  });
});

describe('القرار 4: العودة خلال المهلة', () => {
  it('نبضة منه قبل انتهاء المهلة تلغي الانقطاع فلا مهلة عليه', async () => {
    at(6000); await beat(A, B); at(12_000); await beat(A, B); at(12_001); await beat(A);
    expect(pl(C).offlineSince).toBe(T0 + 12_001);
    at(22_000); await beat(C); // قبل 22001 بملّي ثانية واحدة
    expect(pl(C).offlineSince).toBeNull();
    at(22_001); await beat(A, B);
    expect(timeoutsOf((await play.tick(A, code)).events, C)).toBe(0);
    expect(pl(C).timeouts).toBe(0);
  });
  it('حركة منه (سحب) تُعدّ عودة أيضاً', async () => {
    at(6000); await beat(A, B); at(12_000); await beat(A, B); at(12_001); await beat(A);
    at(20_000); await play.act(C, code, { type: 'draw' });
    expect(pl(C).offlineSince).toBeNull();
    expect(pl(C).timeouts).toBe(0);
  });
  it('عودته بعد انسحابه التلقائي لا تُرجعه إلى اللعب', async () => {
    at(6000); await beat(A, B); at(12_000); await beat(A, B); at(12_001); await beat(A);
    at(22_001); await play.tick(A, code); await setTurn(C);
    const t1 = clock - T0; at(t1 + 10_000); await play.tick(A, code);
    expect(pl(C).status).toBe('withdrawn');
    at(t1 + 11_000); await beat(C).catch(() => {});
    expect(pl(C).status).toBe('withdrawn');
  });
});
