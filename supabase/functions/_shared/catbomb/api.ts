/** توجيه طلبات العميل إلى خدمتي الغرف واللعب. مستقل عن بيئة التشغيل (لا Deno ولا شبكة هنا). */
import { CbError } from './types.ts';
import type { CbPlayService } from './play.ts';
import type { CbRoomService } from './rooms.ts';
import type { CbWalletService } from './wallet.ts';

type Data = Record<string, unknown>;
export interface CbServices { rooms: CbRoomService; play: CbPlayService; wallet: CbWalletService }

export function handlers(s: CbServices): Record<string, (uid: string, d: Data) => Promise<unknown>> {
  return {
    createRoom: (u, d) => s.rooms.createRoom(u, d.name, { avatar: d.avatar }),
    createBotRoom: (u, d) => s.rooms.createBotRoom(u, d.name, { avatar: d.avatar }),
    joinRoom: (u, d) => s.rooms.joinRoom(u, d.name, d.code, d.avatar),
    setReady: (u, d) => s.rooms.setReady(u, d.code, d.ready),
    startMatch: (u, d) => s.rooms.startMatch(u, d.code),
    leaveRoom: (u, d) => s.rooms.leaveRoom(u, d.code),
    requestRematch: (u, d) => s.rooms.requestRematch(u, d.code, d.want ?? true),
    currentRoom: (u) => s.rooms.currentRoom(u),
    roomView: (u, d) => s.rooms.getRoomView(u, d.code),
    touch: (u, d) => s.rooms.touch(u, d.code),
    act: (u, d) => s.play.act(u, d.code, d.action),
    tick: (u, d) => s.play.tick(u, d.code),
    heartbeat: (u, d) => s.play.heartbeat(u, d.code),
    disconnect: (u, d) => s.play.disconnect(u, d.code),
    wallet: (u) => s.wallet.get(u),
    claimDaily: (u) => s.wallet.claimDaily(u),
    buyItem: (u, d) => s.wallet.buy(u, d.item),
    equipItem: (u, d) => s.wallet.equip(u, d.slot, d.item ?? null),
  };
}

export async function dispatch(
  services: CbServices, uid: string, body: unknown,
): Promise<{ status: number; body: object }> {
  const { name, data } = (body ?? {}) as { name?: unknown; data?: unknown };
  const table = handlers(services);
  if (typeof name !== 'string' || !Object.hasOwn(table, name)) {
    return { status: 400, body: { message: 'طلب غير معروف' } };
  }
  if (data !== undefined && data !== null && (typeof data !== 'object' || Array.isArray(data))) {
    return { status: 400, body: { message: 'طلب غير صحيح' } };
  }
  try {
    return { status: 200, body: { data: await table[name](uid, (data ?? {}) as Data) } };
  } catch (e) {
    if (e instanceof CbError) {
      const extra = (e as CbError & { data?: Record<string, unknown> }).data;
      return { status: 400, body: { message: e.message, code: e.code, ...(extra ? { data: extra } : {}) } };
    }
    console.error(e);
    return { status: 500, body: { message: 'خطأ في الخادم' } };
  }
}
