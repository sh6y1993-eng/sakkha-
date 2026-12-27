import { buildDeck, shuffle } from './engine/deck.ts';
import { abandon, applyAction, createGame, endByTime, GameError, timeoutTurn } from './engine/engine.ts';
import { chooseAction, chooseShield, AI_AVATAR, AI_NAME, AI_UID } from './engine/ai.ts';
import { AI_THINK_MIN_MS, AI_THINK_SPREAD_MS, aiTierOf, CHAT_GAP_MS, CHAT_PHRASES, levelOf, MATCH_MS, TURN_MS, xpAward, type AiTier } from './engine/table.ts';
import type { Action, GameEvent, GameState } from './engine/types.ts';
import { publicView } from './engine/view.ts';
import type { Store, Tx } from './store.ts';

export interface Room {
  code: string;
  hostUid: string;
  guestUid: string | null;
  playerUids: string[];
  names: Record<string, string>;
  status: 'waiting' | 'playing' | 'finished' | 'closed';
  matchId: string | null;
  rematch: string[];
  createdAt: number;
  /** صورة كل لاعب (رقم الأفاتار)، والرهان المعروض (غير مرتبط برصيد بعد)، وجاهزية اللاعبين، وموعد البدء */
  avatars?: Record<string, number>;
  stake?: number;
  ready?: string[];
  startAt?: number | null;
  /** لاعب رصيده لا يكفي للرهان عند محاولة البدء */
  blocked?: string | null;
  /** غرفة تدريب ضد الذكاء الاصطناعي (بدون رهان): درجة الصعوبة تتبع مستوى اللاعب */
  ai?: { tier: AiTier };
}

/** الرصيد داخل اللعبة (ليس مالاً حقيقياً). يُحفظ في playerStats/{uid}.balance ويبدأ بـ 10,000. */
export const START_BALANCE = 10_000;
const balanceOf = (s?: Record<string, any>) => (typeof s?.balance === 'number' ? s.balance : START_BALANCE);
const LOW_BALANCE = 'رصيدك لا يكفي لهذا الرهان';

export const STAKES = [1000, 5000, 10000];
export const COUNTDOWN_MS = 3000;
const cleanAvatar = (raw: unknown) => (Number.isInteger(raw) && (raw as number) >= 0 && (raw as number) <= 9 ? (raw as number) : 0);
const cleanStake = (raw: unknown) => (STAKES.includes(raw as number) ? (raw as number) : undefined);

interface Secret {
  code: string;
  names: Record<string, string>;
  eventCount: number;
  state: GameState;
  stake?: number;
  /** نهاية الدور الحالي (توقيت الخادم) */
  deadline?: number | null;
  /** نهاية المباراة كلها */
  endsAt?: number | null;
  /** آخر رسالة محادثة لكل لاعب (للحد من التكرار) */
  chatAt?: Record<string, number>;
  /** مباراة ضد الذكاء الاصطناعي */
  ai?: { tier: AiTier };
  /** موعد حركة الخصم الآلي القادمة (يفرضه الخادم)، أو null إن لم يكن دوره */
  aiAt?: number | null;
}

/** التحدي اليومي: العب هذا العدد من المباريات المكتملة في يوم الكويت. */
export const CHALLENGE_TARGET = 3;
const KUWAIT_OFFSET_MS = 3 * 3600_000;
export const kuwaitDay = (ms: number) => new Date(ms + KUWAIT_OFFSET_MS).toISOString().slice(0, 10);

export interface Profile { code: string; name: string }

export interface Deps {
  store: Store;
  randomInt: (n: number) => number;
  newId: () => string;
  now: () => number;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ROOM_DIGITS = '0123456789';
const PRESENCE_FRESH_MS = 45_000;

export function cleanName(raw: unknown): string {
  const name = typeof raw === 'string'
    ? raw.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').trim()
    : '';
  if (!name || [...name].length > 20) throw new GameError('bad-name', 'اكتب اسماً من 1 إلى 20 حرفاً');
  return name;
}

export function cleanCode(raw: unknown): string {
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (!/^[A-HJKMNP-Z0-9]{6}$/.test(code)) throw new GameError('bad-code', 'كود الغرفة ستة أحرف وأرقام');
  return code;
}

function cleanId(raw: unknown): string {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(raw)) {
    throw new GameError('bad-id', 'معرّف غير صحيح');
  }
  return raw;
}

/** يأخذ الحقول المعروفة فقط من حركة العميل. */
function cleanAction(raw: unknown): Action {
  const a = (raw ?? {}) as Record<string, unknown>;
  switch (a.type) {
    case 'draw': return { type: 'draw' };
    case 'joker':
    case 'burn':
    case 'killer': return { type: a.type, slot: a.slot as number };
    case 'shield': return { type: 'shield', use: a.use as boolean };
    default: throw new GameError('bad-action', 'حركة غير معروفة');
  }
}

/** كود الغرفة: 4 أرقام (الجديد). الغرف القديمة بستة خانات تبقى مقبولة. */
export function cleanRoomCode(raw: unknown): string {
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (!/^\d{4}$/.test(code) && !/^[A-HJKMNP-Z0-9]{6}$/.test(code)) throw new GameError('bad-code', 'كود الغرفة أربعة أرقام');
  return code;
}

export class GameService {
  constructor(private d: Deps) {}

  private async freeCode(tx: Tx): Promise<string> {
    // 4 أرقام = 10,000 كود فقط، فنعيد استخدام كود غرفة منتهية/مغلقة منذ أكثر من ساعة.
    for (let attempt = 0; attempt < 40; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) code += ROOM_DIGITS[this.d.randomInt(ROOM_DIGITS.length)];
      const old = await tx.get<Room>(`rooms/${code}`);
      if (!old) return code;
      if ((old.status === 'closed' || old.status === 'finished') && this.d.now() - old.createdAt > 3_600_000) return code;
    }
    throw new GameError('busy', 'تعذّر توليد كود، حاول مرة أخرى');
  }

  private newRoom(code: string, uid: string, name: string, avatar = 0, stake?: number): Room {
    return {
      code, hostUid: uid, guestUid: null, playerUids: [uid], names: { [uid]: name }, avatars: { [uid]: avatar },
      ...(stake ? { stake } : {}), ready: [], startAt: null,
      status: 'waiting', matchId: null, rematch: [], createdAt: this.d.now(),
    };
  }

  createRoom(uid: string, rawName: unknown, opts: { avatar?: unknown; stake?: unknown } = {}) {
    const name = cleanName(rawName);
    const avatar = cleanAvatar(opts.avatar);
    const stake = cleanStake(opts.stake);
    return this.d.store.run(async (tx) => {
      if (stake && balanceOf(await tx.get<Record<string, any>>(`playerStats/${uid}`)) < stake) throw new GameError('low-balance', LOW_BALANCE);
      const code = await this.freeCode(tx);
      tx.set(`rooms/${code}`, this.newRoom(code, uid, name, avatar, stake));
      tx.set(`users/${uid}`, { name, updatedAt: this.d.now() });
      return { code };
    });
  }

  private seat(tx: Tx, room: Room, uid: string, name: string, avatar = 0) {
    tx.set(`rooms/${room.code}`, {
      ...room, guestUid: uid, playerUids: [room.hostUid, uid], names: { ...room.names, [uid]: name },
      avatars: { ...room.avatars, [uid]: avatar }, ready: [], startAt: null, blocked: null,
    });
    tx.set(`users/${uid}`, { name, updatedAt: this.d.now() });
  }

  joinRoom(uid: string, rawName: unknown, rawCode: unknown, rawAvatar?: unknown) {
    const name = cleanName(rawName);
    const avatar = cleanAvatar(rawAvatar);
    const code = cleanRoomCode(rawCode);
    return this.d.store.run(async (tx) => {
      const room = await tx.get<Room>(`rooms/${code}`);
      if (!room || room.status === 'closed') throw new GameError('no-room', 'لا توجد غرفة بهذا الكود');
      if (room.playerUids.includes(uid)) return { code }; // عودة لاعب إلى غرفته
      if (room.guestUid || room.status !== 'waiting') throw new GameError('full', 'الغرفة ممتلئة');
      if (room.stake && balanceOf(await tx.get<Record<string, any>>(`playerStats/${uid}`)) < room.stake) throw new GameError('low-balance', LOW_BALANCE);
      this.seat(tx, room, uid, name, avatar);
      return { code };
    });
  }

  /** «لعب أونلاين»: يدخلك على لاعب ينتظر، وإلا يفتح غرفة تنتظر خصماً. */
  quickMatch(uid: string, rawName: unknown, rawAvatar?: unknown) {
    const name = cleanName(rawName);
    const avatar = cleanAvatar(rawAvatar);
    return this.d.store.run(async (tx) => {
      const open = await tx.get<{ code: string }>('matchmaking/open');
      const room = open && (await tx.get<Room>(`rooms/${open.code}`));
      if (room && room.status === 'waiting' && !room.guestUid) {
        if (room.hostUid === uid) return { code: room.code };
        const presence = await tx.get<{ at: unknown }>(`rooms/${room.code}/presence/${room.hostUid}`);
        const seen = Math.max(toMillis(presence?.at), room.createdAt);
        if (this.d.now() - seen < PRESENCE_FRESH_MS) {
          this.seat(tx, room, uid, name, avatar);
          tx.delete('matchmaking/open');
          return { code: room.code };
        }
      }
      const code = await this.freeCode(tx);
      tx.set(`rooms/${code}`, this.newRoom(code, uid, name, avatar));
      tx.set('matchmaking/open', { code });
      tx.set(`users/${uid}`, { name, updatedAt: this.d.now() });
      return { code };
    });
  }

  /** يخصم الرهان من اللاعبين عند بدء المباراة (يُحجز حتى النهاية). إن نقص رصيد أحدهما لا تبدأ. */
  private async openMatch(tx: Tx, room: Room): Promise<{ matchId: string | null }> {
    const stake = room.ai ? 0 : room.stake ?? 0;
    // التدريب: درجة الصعوبة من مستوى اللاعب الحالي (تُقرأ قبل أي كتابة)
    const humanStats = room.ai ? await tx.get<Record<string, any>>(`playerStats/${room.hostUid}`) : undefined;
    const rows: [string, Record<string, any> | undefined][] = [];
    if (stake) for (const p of room.playerUids) rows.push([p, await tx.get<Record<string, any>>(`playerStats/${p}`)]);
    const lacking = rows.find(([, st]) => balanceOf(st) < stake);
    if (lacking) {
      tx.set(`rooms/${room.code}`, { ...room, ready: [], startAt: null, rematch: [], blocked: lacking[0] });
      return { matchId: null };
    }
    for (const [p, st] of rows) tx.set(`playerStats/${p}`, { ...(st ?? {}), balance: balanceOf(st) - stake });
    const matchId = this.d.newId();
    const players: [string, string] = [room.hostUid, room.guestUid!];
    const { state, events } = createGame(
      players,
      shuffle(buildDeck(), this.d.randomInt),
      players[this.d.randomInt(2)],
    );
    const ai = room.ai ? { tier: aiTierOf(levelOf(humanStats?.xp ?? 0)) } : undefined;
    const secret: Secret = { code: room.code, names: room.names, eventCount: 0, state, deadline: this.d.now() + TURN_MS, endsAt: this.d.now() + MATCH_MS, ...(stake ? { stake } : {}), ...(ai ? { ai } : {}) };
    this.persist(tx, matchId, secret, events);
    tx.set(`rooms/${room.code}`, { ...room, status: 'playing', matchId, rematch: [], ready: [], startAt: null, blocked: null, ...(ai ? { ai } : {}) });
    return { matchId };
  }

  private persist(tx: Tx, matchId: string, secret: Secret, events: GameEvent[]) {
    const { state } = secret;
    if (secret.ai) {
      const due = state.status === 'playing' && (state.pending ? state.pending.defender === AI_UID : state.turn === AI_UID);
      secret.aiAt = due ? this.d.now() + AI_THINK_MIN_MS + this.d.randomInt(AI_THINK_SPREAD_MS) : null;
    }
    for (const event of events) {
      secret.eventCount += 1;
      tx.set(`matchEvents/${matchId}/events/${String(secret.eventCount).padStart(4, '0')}`, {
        ...event, n: secret.eventCount, at: this.d.now(),
      });
    }
    tx.set(`matchSecrets/${matchId}`, secret);
    tx.set(`matches/${matchId}`, publicView(state, secret.names, secret.code, secret.deadline ?? null, secret.endsAt ?? null));
    for (const p of state.players) tx.set(`matches/${matchId}/hands/${p}`, { cards: state.hands[p] });
  }

  startMatch(uid: string, rawCode: unknown) {
    const code = cleanRoomCode(rawCode);
    return this.d.store.run(async (tx) => {
      const room = await tx.get<Room>(`rooms/${code}`);
      if (!room) throw new GameError('no-room', 'لا توجد غرفة بهذا الكود');
      if (!room.playerUids.includes(uid)) throw new GameError('not-player', 'لست لاعباً في هذه الغرفة');
      if (room.status === 'playing') return { matchId: room.matchId! };
      if (room.status !== 'waiting' || !room.guestUid) throw new GameError('not-ready', 'بانتظار اللاعب الثاني');
      // لا تبدأ المباراة إلا بعد أن يضغط اللاعبان «جاهز» وينتهي العدّ التنازلي
      const both = room.playerUids.every((p) => room.ready?.includes(p));
      if (!both || room.startAt == null || this.d.now() < room.startAt) throw new GameError('not-ready', 'بانتظار جاهزية اللاعبين');
      return this.openMatch(tx, room);
    });
  }

  /** «جاهز» / إلغاء الجاهزية. إذا جهز اللاعبان يبدأ العدّ التنازلي (3 ثوانٍ) وتبدأ المباراة بعده. */
  setReady(uid: string, rawCode: unknown, ready: unknown) {
    const code = cleanRoomCode(rawCode);
    if (typeof ready !== 'boolean') throw new GameError('bad-ready', 'قرار غير صحيح');
    return this.d.store.run(async (tx) => {
      const room = await tx.get<Room>(`rooms/${code}`);
      if (!room || !room.playerUids.includes(uid)) throw new GameError('no-room', 'لا توجد غرفة بهذا الكود');
      if (room.status !== 'waiting' || !room.guestUid) throw new GameError('not-ready', 'بانتظار اللاعب الثاني');
      const set = new Set(room.ready ?? []);
      if (ready) set.add(uid); else set.delete(uid);
      const both = room.playerUids.every((p) => set.has(p));
      const startAt = both ? (room.startAt ?? this.d.now() + COUNTDOWN_MS) : null;
      tx.set(`rooms/${code}`, { ...room, ready: [...set], startAt, blocked: null });
      return { startAt };
    });
  }

  /** نتائج مباراة منتهية: تُقرأ الإحصاءات أولاً ثم تُعاد دالة تكتبها. */
  private async prepareStats(tx: Tx, state: GameState, stake = 0, ai?: { tier: AiTier }) {
    if (state.status !== 'finished' || state.result!.reason === 'abandoned') return () => {};
    if (ai) {
      // التدريب: يزيد XP وعدّادات التدريب فقط، ولا يمس الرصيد ولا التحدي اليومي ولا إحصاءات اللاعبين
      const human = state.players.find((p) => p !== AI_UID)!;
      const old = (await tx.get<Record<string, any>>(`playerStats/${human}`)) ?? {};
      const won = state.result!.winner;
      const outcome = won === null ? 'draw' : won === human ? 'win' : 'loss';
      return () => {
        tx.set(`playerStats/${human}`, {
          ...old,
          xp: (old.xp ?? 0) + xpAward(outcome, ai.tier),
          aiGames: (old.aiGames ?? 0) + 1,
          aiWins: (old.aiWins ?? 0) + (outcome === 'win' ? 1 : 0),
        });
      };
    }
    // بالتتابع: المعاملة اتصال واحد
    const rows: [string, Record<string, any> | undefined][] = [];
    for (const p of state.players) rows.push([p, await tx.get<Record<string, any>>(`playerStats/${p}`)]);
    const today = kuwaitDay(this.d.now());
    return () => {
      for (const [p, old = {}] of rows) {
        // عدّاد اليوم (نحتفظ بآخر 14 يوماً) وعدد الأيام التي اكتمل فيها التحدي
        const before = (old.daily?.[today] as number | undefined) ?? 0;
        const days = { ...(old.daily ?? {}), [today]: before + 1 };
        const daily = Object.fromEntries(Object.entries(days).sort().slice(-14));
        const challengeDays = (old.challengeDays ?? 0)
          + (before < CHALLENGE_TARGET && before + 1 >= CHALLENGE_TARGET ? 1 : 0);
        const s = state.stats[p];
        const add = (k: string, v: number) => (old[k] ?? 0) + v;
        const won = state.result!.winner;
        // الرهان: الفائز يأخذ الرهانين، والتعادل يردّ لكل لاعب رهانه
        const payout = !stake ? 0 : won ? (won === p ? stake * 2 : 0) : stake;
        tx.set(`playerStats/${p}`, {
          ...old,
          ...(stake ? { balance: balanceOf(old) + payout } : {}),
          games: add('games', 1),
          wins: add('wins', won === p ? 1 : 0),
          defeats: add('defeats', won && won !== p ? 1 : 0),
          draws: add('draws', won ? 0 : 1),
          covered: add('covered', state.result!.covered[p]),
          duplicates: add('duplicates', s.duplicates),
          jokersUsed: add('jokersUsed', s.jokersUsed),
          burnsUsed: add('burnsUsed', s.burnsUsed),
          shieldsUsed: add('shieldsUsed', s.shieldsUsed),
          killersUsed: add('killersUsed', s.killersUsed),
          losses: add('losses', s.losses),
          daily,
          challengeDays,
        });
      }
    };
  }

  playAction(uid: string, rawMatchId: unknown, rawAction: unknown, version: unknown) {
    const matchId = cleanId(rawMatchId);
    const action = cleanAction(rawAction);
    return this.d.store.run(async (tx) => {
      const secret = await tx.get<Secret>(`matchSecrets/${matchId}`);
      if (!secret || !secret.state.players.includes(uid)) throw new GameError('no-match', 'المباراة غير موجودة');
      // يمنع تنفيذ الحركة مرتين (نقرة مزدوجة أو إعادة إرسال بعد انقطاع)
      if (version !== secret.state.version) throw new GameError('stale', 'تغيّرت الطاولة، حاول مرة أخرى');
      if (secret.endsAt != null && this.d.now() >= secret.endsAt) throw new GameError('time-up', 'انتهى وقت المباراة');
      const { state, events } = applyAction(secret.state, uid, action);
      const room = await tx.get<Room>(`rooms/${secret.code}`);
      const writeStats = await this.prepareStats(tx, state, secret.stake, secret.ai);
      this.persist(tx, matchId, { ...secret, state, deadline: this.d.now() + TURN_MS }, events);
      if (state.status === 'finished' && room?.matchId === matchId) {
        tx.set(`rooms/${room.code}`, { ...room, status: 'finished' });
      }
      writeStats();
      return { version: state.version };
    });
  }

  /** انتهى وقت الدور (15 ثانية): يقبله الخادم من أي لاعب، لكن فقط بعد الموعد الفعلي. */
  timeoutTurn(uid: string, rawMatchId: unknown, version: unknown) {
    const matchId = cleanId(rawMatchId);
    return this.d.store.run(async (tx) => {
      const secret = await tx.get<Secret>(`matchSecrets/${matchId}`);
      if (!secret || !secret.state.players.includes(uid)) throw new GameError('no-match', 'المباراة غير موجودة');
      if (version !== secret.state.version) throw new GameError('stale', 'تغيّرت الطاولة، حاول مرة أخرى');
      if (secret.state.status !== 'playing') throw new GameError('finished', 'انتهت المباراة');
      if (secret.endsAt != null && this.d.now() >= secret.endsAt) throw new GameError('time-up', 'انتهى وقت المباراة');
      if (secret.deadline == null || this.d.now() < secret.deadline) throw new GameError('too-early', 'الوقت ما انتهى');
      // الخصم الآلي لا ينتهي وقته: إن كان الدور له (أو قرار الحماية) يلعب حركته الآن بدل تخطّيه،
      // وإلا يستطيع اللاعب ألا يطلب aiMove وينتظر 15 ثانية فيتخطى كل أدوار الخصم ويفوز دائماً.
      if (secret.ai && secret.aiAt != null) return this.runAi(tx, matchId, secret, secret.ai);
      const { state, events } = timeoutTurn(secret.state);
      const room = await tx.get<Room>(`rooms/${secret.code}`);
      const writeStats = await this.prepareStats(tx, state, secret.stake, secret.ai);
      this.persist(tx, matchId, { ...secret, state, deadline: this.d.now() + TURN_MS }, events);
      if (state.status === 'finished' && room?.matchId === matchId) {
        tx.set(`rooms/${room.code}`, { ...room, status: 'finished' });
      }
      writeStats();
      return { version: state.version };
    });
  }

  /** انتهت مدة المباراة (5 دقائق): يُعلن الخادم النتيجة بعدد الخانات، ويقبله من أي لاعب بعد الموعد فقط. */
  endMatch(uid: string, rawMatchId: unknown) {
    const matchId = cleanId(rawMatchId);
    return this.d.store.run(async (tx) => {
      const secret = await tx.get<Secret>(`matchSecrets/${matchId}`);
      if (!secret || !secret.state.players.includes(uid)) throw new GameError('no-match', 'المباراة غير موجودة');
      if (secret.state.status !== 'playing') throw new GameError('finished', 'انتهت المباراة');
      if (secret.endsAt == null || this.d.now() < secret.endsAt) throw new GameError('too-early', 'وقت المباراة ما انتهى');
      const { state, events } = endByTime(secret.state);
      const room = await tx.get<Room>(`rooms/${secret.code}`);
      const writeStats = await this.prepareStats(tx, state, secret.stake, secret.ai);
      this.persist(tx, matchId, { ...secret, state, deadline: null }, events);
      if (room?.matchId === matchId) tx.set(`rooms/${room.code}`, { ...room, status: 'finished' });
      writeStats();
      return { version: state.version };
    });
  }

  /** رسالة جاهزة: رقمها فقط من القائمة المعتمدة، بفاصل ثانيتين بين الرسائل. */
  sendChat(uid: string, rawMatchId: unknown, rawPhrase: unknown) {
    const matchId = cleanId(rawMatchId);
    if (!Number.isInteger(rawPhrase) || (rawPhrase as number) < 0 || (rawPhrase as number) >= CHAT_PHRASES.length) {
      throw new GameError('bad-phrase', 'رسالة غير معروفة');
    }
    const phrase = rawPhrase as number;
    return this.d.store.run(async (tx) => {
      const secret = await tx.get<Secret>(`matchSecrets/${matchId}`);
      if (!secret || !secret.state.players.includes(uid)) throw new GameError('no-match', 'المباراة غير موجودة');
      if (secret.state.status !== 'playing') throw new GameError('finished', 'انتهت المباراة');
      const now = this.d.now();
      if (now - (secret.chatAt?.[uid] ?? 0) < CHAT_GAP_MS) throw new GameError('slow-down', 'انتظر لحظة قبل رسالتك التالية');
      this.persist(tx, matchId, { ...secret, chatAt: { ...(secret.chatAt ?? {}), [uid]: now } }, [{ type: 'chat', by: uid, phrase }]);
      return { ok: true };
    });
  }

  leaveRoom(uid: string, rawCode: unknown) {
    const code = cleanRoomCode(rawCode);
    return this.d.store.run(async (tx) => {
      const room = await tx.get<Room>(`rooms/${code}`);
      if (!room || !room.playerUids.includes(uid) || room.status === 'closed') return { ok: true };
      const open = await tx.get<{ code: string }>('matchmaking/open');
      const secret = room.status === 'playing'
        ? await tx.get<Secret>(`matchSecrets/${room.matchId}`)
        : undefined;

      if (room.status === 'waiting' && uid === room.guestUid) {
        const names = { [room.hostUid]: room.names[room.hostUid] };
        tx.set(`rooms/${code}`, { ...room, guestUid: null, playerUids: [room.hostUid], names, ready: [], startAt: null });
        return { ok: true };
      }
      if (secret) {
        // من يغادر وسط المباراة يخسر رهانه، وخصمه يأخذ الرهانين
        if (secret.stake && secret.state.status === 'playing') {
          const opp = secret.state.players.find((p) => p !== uid)!;
          const st = await tx.get<Record<string, any>>(`playerStats/${opp}`);
          tx.set(`playerStats/${opp}`, { ...(st ?? {}), balance: balanceOf(st) + secret.stake * 2 });
        }
        const { state, events } = abandon(secret.state);
        this.persist(tx, room.matchId!, { ...secret, state }, events);
      }
      tx.set(`rooms/${code}`, { ...room, status: 'closed' });
      if (open?.code === code) tx.delete('matchmaking/open');
      return { ok: true };
    });
  }

  /** ملف اللاعب العلني: كود صداقة ثابت واسم العرض. */
  ensureProfile(uid: string, rawName: unknown) {
    const name = cleanName(rawName);
    return this.d.store.run(async (tx) => {
      const mine = await tx.get<Profile>(`profiles/${uid}`);
      if (mine) {
        if (mine.name !== name) tx.set(`profiles/${uid}`, { ...mine, name });
        return { code: mine.code };
      }
      let fresh = '';
      for (let i = 0; i < 20 && !fresh; i++) {
        let c = '';
        for (let k = 0; k < 6; k++) c += CODE_ALPHABET[this.d.randomInt(CODE_ALPHABET.length)];
        if (!(await tx.get(`profileCodes/${c}`))) fresh = c;
      }
      if (!fresh) throw new GameError('busy', 'حاول مرة أخرى');
      tx.set(`profiles/${uid}`, { code: fresh, name });
      return { code: fresh };
    });
  }

  /** إضافة صديق بكوده. الإضافة متبادلة فوراً: من يملك كودك يستطيع إضافتك. */
  addFriend(uid: string, rawCode: unknown) {
    const code = cleanCode(rawCode);
    return this.d.store.run(async (tx) => {
      const me = await tx.get<Profile>(`profiles/${uid}`);
      if (!me) throw new GameError('no-profile', 'سجّل دخولك أولاً');
      const found = await tx.get<{ uid: string }>(`profileCodes/${code}`);
      if (!found) throw new GameError('no-player', 'لا يوجد لاعب بهذا الكود');
      if (found.uid === uid) throw new GameError('self', 'هذا كودك أنت');
      const friend = await tx.get<Profile>(`profiles/${found.uid}`);
      const already = await tx.get(`friendships/${uid}/${found.uid}`);
      if (!friend) throw new GameError('no-player', 'لا يوجد لاعب بهذا الكود');
      if (already) throw new GameError('already', `${friend.name} في قائمة أصدقائك`);
      const at = this.d.now();
      tx.set(`friendships/${uid}/${found.uid}`, { uid: found.uid, name: friend.name, code: friend.code, at });
      tx.set(`friendships/${found.uid}/${uid}`, { uid, name: me.name, code: me.code, at });
      return { name: friend.name };
    });
  }

  /** دعوة صديق لغرفتك (أنت مضيفها وما زالت بانتظار لاعب). دعوة واحدة نشطة لكل صديق. */
  inviteFriend(uid: string, rawFriend: unknown, rawCode: unknown) {
    const friend = cleanId(rawFriend);
    const code = cleanRoomCode(rawCode);
    return this.d.store.run(async (tx) => {
      const link = await tx.get(`friendships/${uid}/${friend}`);
      const room = await tx.get<Room>(`rooms/${code}`);
      const me = await tx.get<Profile>(`profiles/${uid}`);
      if (!link) throw new GameError('not-friend', 'هذا اللاعب ليس في أصدقائك');
      if (!room || room.hostUid !== uid || room.status !== 'waiting' || room.guestUid) {
        throw new GameError('bad-room', 'الدعوة تنفع لغرفتك وهي بانتظار لاعب');
      }
      tx.set(`invites/${friend}`, { fromUid: uid, fromName: me?.name ?? room.names[uid] ?? '', code, at: this.d.now() });
      return { ok: true };
    });
  }

  dismissInvite(uid: string) {
    return this.d.store.run(async (tx) => {
      tx.delete(`invites/${uid}`);
      return { ok: true };
    });
  }

  /** تدريب ضد الذكاء الاصطناعي: غرفة بدون رهان تبدأ المباراة فيها فوراً. */
  startAiMatch(uid: string, rawName: unknown, rawAvatar?: unknown) {
    const name = cleanName(rawName);
    const avatar = cleanAvatar(rawAvatar);
    return this.d.store.run(async (tx) => {
      const code = await this.freeCode(tx);
      const room: Room = {
        code, hostUid: uid, guestUid: AI_UID, playerUids: [uid, AI_UID],
        names: { [uid]: name, [AI_UID]: AI_NAME }, avatars: { [uid]: avatar, [AI_UID]: AI_AVATAR },
        ready: [], startAt: null, status: 'waiting', matchId: null, rematch: [], createdAt: this.d.now(), ai: { tier: 0 },
      };
      const { matchId } = await this.openMatch(tx, room); // القراءات أولاً ثم الكتابات
      tx.set(`users/${uid}`, { name, updatedAt: this.d.now() });
      return { code, matchId };
    });
  }

  /** حركة الخصم الآلي. يستدعيها اللاعب بعد مهلة التفكير، ويرفضها الخادم قبل موعدها. الخادم هو من يقرر الحركة. */
  aiMove(uid: string, rawMatchId: unknown, version: unknown) {
    const matchId = cleanId(rawMatchId);
    return this.d.store.run(async (tx) => {
      const secret = await tx.get<Secret>(`matchSecrets/${matchId}`);
      if (!secret || !secret.state.players.includes(uid)) throw new GameError('no-match', 'المباراة غير موجودة');
      if (!secret.ai) throw new GameError('not-ai', 'هذه ليست مباراة ضد الذكاء الاصطناعي');
      if (version !== secret.state.version) throw new GameError('stale', 'تغيّرت الطاولة، حاول مرة أخرى');
      if (secret.state.status !== 'playing') throw new GameError('finished', 'انتهت المباراة');
      if (secret.endsAt != null && this.d.now() >= secret.endsAt) throw new GameError('time-up', 'انتهى وقت المباراة');
      if (secret.aiAt == null) throw new GameError('not-ai-turn', 'ليس دور الخصم الآلي');
      if (this.d.now() < secret.aiAt) throw new GameError('too-early', 'الخصم الآلي يفكّر');
      return this.runAi(tx, matchId, secret, secret.ai);
    });
  }

  /** ينفّذ حركة الخصم الآلي التي يقررها الخادم. يستدعيها aiMove وtimeoutTurn بعد تحقق كل منهما من شروطه. */
  private async runAi(tx: Tx, matchId: string, secret: Secret, ai: NonNullable<Secret['ai']>) {
    const s = secret.state;
    const action: Action = s.pending
      ? { type: 'shield', use: chooseShield(s, ai.tier, this.d.randomInt) }
      : chooseAction(s, AI_UID, ai.tier, this.d.randomInt);
    const { state, events } = applyAction(s, AI_UID, action);
    const room = await tx.get<Room>(`rooms/${secret.code}`);
    const writeStats = await this.prepareStats(tx, state, secret.stake, ai);
    this.persist(tx, matchId, { ...secret, state, deadline: this.d.now() + TURN_MS }, events);
    if (state.status === 'finished' && room?.matchId === matchId) tx.set(`rooms/${room.code}`, { ...room, status: 'finished' });
    writeStats();
    return { version: state.version };
  }

  /** إعادة اللعب تبدأ عندما يطلبها الطرفان. */
  rematch(uid: string, rawCode: unknown) {
    const code = cleanRoomCode(rawCode);
    return this.d.store.run(async (tx) => {
      const room = await tx.get<Room>(`rooms/${code}`);
      if (!room || !room.playerUids.includes(uid)) throw new GameError('no-room', 'لا توجد غرفة بهذا الكود');
      if (room.status === 'playing') return { matchId: room.matchId! };
      if (room.status !== 'finished') throw new GameError('closed', 'غادر خصمك الغرفة');
      if (room.ai) return this.openMatch(tx, room); // الخصم الآلي يوافق دائماً
      const rematch = [...new Set([...room.rematch, uid])];
      if (rematch.length < 2) {
        tx.set(`rooms/${code}`, { ...room, rematch });
        return { matchId: null };
      }
      return this.openMatch(tx, room);
    });
  }
}

function toMillis(v: unknown): number {
  if (typeof v === 'number') return v;
  const t = v as { toMillis?: () => number } | undefined;
  return t?.toMillis?.() ?? 0;
}