/**
 * سيناريو الاحتفاظ والتنظيف: يُشغَّل بنفس الخطوات على مخزن الذاكرة وعلى Postgres، ويُقارَن بنفس الملاحظات المتوقعة.
 * (ليس ملف اختبار: يستورده retention.test.ts واختبار ترحيل القاعدة.)
 */
import { CbRoomService } from '../../functions/_shared/catbomb/rooms.ts';
import type { CbRoom } from '../../functions/_shared/catbomb/rooms.ts';
import type { CbStore } from '../../functions/_shared/catbomb/store.ts';
import { publicView } from '../../functions/_shared/catbomb/view.ts';
import type { PublicView } from '../../functions/_shared/catbomb/view.ts';
import { playBotGame } from './bot.ts';

const H = 3_600_000;
const D = 24 * H;

export interface Env { svc: CbRoomService; store: CbStore; clock: { t: number }; uid: () => string }

/** يعدّل الصورة العلنية إلى مباراة منتهية فعلية من المحرك لنفس اللاعبين. */
export async function endedView(store: CbStore, code: string, matchId: string, uids: string[]): Promise<void> {
  const v = publicView(playBotGame(uids.length, 4242).state);
  v.players = v.players.map((p, i) => ({ ...p, uid: uids[i] }));
  await store.run(async (tx) => { tx.set(`cbViews/${matchId}`, { code, view: v as PublicView }); });
}

export async function retentionScenario(env: Env): Promise<Record<string, unknown>[]> {
  const { svc, store, clock, uid } = env;
  const get = <T,>(p: string) => store.run((tx) => tx.get<T>(p));
  const t0 = clock.t;
  const obs: Record<string, unknown>[] = [];

  const mkMatch = async () => {
    const [x, y] = [uid(), uid()];
    const { code } = await svc.createRoom(x, 'x');
    await svc.joinRoom(y, 'y', code);
    await svc.setReady(x, code, true); await svc.setReady(y, code, true);
    clock.t += 3000;
    const { matchId } = await svc.startMatch(x, code);
    clock.t += 1000;
    return { code, matchId, x, y };
  };
  const R1 = await mkMatch();           // مباراة جارية تُبقى حية
  const R2 = await mkMatch();           // ستنتهي ثم تُغلق الغرفة
  const R3 = await mkMatch();           // ستُهجر
  await endedView(store, R2.code, R2.matchId, [R2.x, R2.y]);
  await svc.onMatchEnded(R2.code);
  const tE2 = clock.t;
  clock.t += 5000;
  await svc.leaveRoom(R2.x, R2.code);
  await svc.leaveRoom(R2.y, R2.code);
  const tC2 = clock.t;

  const rooms = { R1: R1.code, R2: R2.code, R3: R3.code };
  const matches = { M1: R1.matchId, M2: R2.matchId, M3: R3.matchId };
  const sym = new Map<number, string>([[tE2, 'tE2'], [tC2, 'tC2']]);
  const look = async (sweep: unknown) => {
    const o: Record<string, unknown> = { sweep, rooms: {}, matches: {}, ended: {}, closedAt: {}, hands: {} };
    for (const [k, c] of Object.entries(rooms)) {
      const r = await get<CbRoom>(`cbRooms/${c}`);
      (o.rooms as Record<string, unknown>)[k] = r ? r.status + (r.matchId ? '' : '/no-match') : 'gone';
      (o.closedAt as Record<string, unknown>)[k] = r?.closedAt == null ? null : sym.get(r.closedAt) ?? `t0+${r.closedAt - t0}`;
    }
    for (const [k, id] of Object.entries(matches)) {
      (o.matches as Record<string, unknown>)[k] = (await get(`cbMatches/${id}`)) ? 'live' : 'gone';
      const e = await get<{ endedAt: number }>(`cbMatchEnds/${id}`);
      (o.ended as Record<string, unknown>)[k] = e ? sym.get(e.endedAt) ?? `t0+${e.endedAt - t0}` : null;
    }
    (o.hands as Record<string, unknown>).M1x = (await get(`cbPrivate/${R1.matchId}/${R1.x}`)) ? 'yes' : 'no';
    (o.hands as Record<string, unknown>).M3x = (await get(`cbPrivate/${R3.matchId}/${R3.x}`)) ? 'yes' : 'no';
    (o.hands as Record<string, unknown>).ptrX2 = (await get(`cbUser/${R2.x}`)) ? 'yes' : 'no';
    obs.push(o);
  };
  /** يتقدم بالزمن مع إبقاء الغرفة الأولى حية (نبضة كل ساعتين) ثم ينظّف. */
  const advance = async (until: number) => {
    while (clock.t < until) {
      clock.t = Math.min(until, clock.t + 2 * H);
      await svc.touch(R1.x, R1.code);
    }
    return svc.sweep();
  };

  await look('start');
  const s1 = await advance(t0 + 4 * H);                       // R3 مهجورة منذ >3 ساعات
  sym.set(clock.t, 'sweep1');
  await look(s1);
  const s2 = await advance(tC2 + 7 * D - 1);                  // قبل 7 أيام على إغلاق R2 بمللي ثانية: تُحذف مباراتها (انتهت قبل) وتبقى الغرفة
  await look(s2);
  const s3 = await advance(tC2 + 7 * D);                      // 7 أيام تماماً: لا حذف بعد (الشرط أقل من الحد)
  await look(s3);
  const s4 = await advance(tC2 + 7 * D + 1);                  // بعد مللي ثانية: تُحذف غرفة R2 بمؤشراتها
  await look(s4);
  const s5 = await advance(t0 + 4 * H + 7 * D);               // 7 أيام تماماً على إغلاق R3 المهجورة
  await look(s5);
  const s6 = await advance(t0 + 4 * H + 7 * D + 1);           // بعد مللي ثانية: تُحذف R3 ومباراتها. R1 الجارية باقية
  await look(s6);
  return obs;
}
