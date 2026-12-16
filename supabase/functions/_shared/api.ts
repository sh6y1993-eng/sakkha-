/** توجيه طلبات العميل إلى GameService. مستقل عن بيئة التشغيل. */
import { GameError } from './engine/engine.ts';
import type { GameService } from './service.ts';

type Data = Record<string, unknown>;

export function handlers(service: GameService): Record<string, (uid: string, d: Data) => Promise<unknown>> {
  return {
    createRoom: (u, d) => service.createRoom(u, d.name, { avatar: d.avatar, stake: d.stake }),
    joinRoom: (u, d) => service.joinRoom(u, d.name, d.code, d.avatar),
    quickMatch: (u, d) => service.quickMatch(u, d.name, d.avatar),
    setReady: (u, d) => service.setReady(u, d.code, d.ready),
    startMatch: (u, d) => service.startMatch(u, d.code),
    playAction: (u, d) => service.playAction(u, d.matchId, d.action, d.version),
    leaveRoom: (u, d) => service.leaveRoom(u, d.code),
    timeoutTurn: (u, d) => service.timeoutTurn(u, d.matchId, d.version),
    endMatch: (u, d) => service.endMatch(u, d.matchId),
    sendChat: (u, d) => service.sendChat(u, d.matchId, d.phrase),
    startAiMatch: (u, d) => service.startAiMatch(u, d.name, d.avatar),
    aiMove: (u, d) => service.aiMove(u, d.matchId, d.version),
    rematch: (u, d) => service.rematch(u, d.code),
    ensureProfile: (u, d) => service.ensureProfile(u, d.name),
    addFriend: (u, d) => service.addFriend(u, d.code),
    inviteFriend: (u, d) => service.inviteFriend(u, d.friend, d.code),
    dismissInvite: (u) => service.dismissInvite(u),
  };
}

export async function dispatch(
  service: GameService, uid: string, body: unknown,
): Promise<{ status: number; body: object }> {
  const { name, data } = (body ?? {}) as { name?: unknown; data?: Data };
  const table = handlers(service);
  if (typeof name !== 'string' || !Object.hasOwn(table, name)) {
    return { status: 400, body: { message: 'طلب غير معروف' } };
  }
  try {
    return { status: 200, body: { data: await table[name](uid, data ?? {}) } };
  } catch (e) {
    if (e instanceof GameError) return { status: 400, body: { message: e.message, code: e.code } };
    console.error(e);
    return { status: 500, body: { message: 'خطأ في الخادم' } };
  }
}
