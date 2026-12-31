/**
 * خدمة غرف «قنبلة القط» (P2-أ): إنشاء الغرف والانضمام والجاهزية وعدّ البدء والإعادة والمتفرجين.
 * فوق مخزن عام (CbStore). لا شبكة ولا قاعدة بيانات ولا واجهة هنا، ولا اعتماد على أي ملف من صكّها.
 * خدمة اللعب نفسها (تنفيذ الحركات والمؤقتات والحضور) تأتي في مرحلة لاحقة؛ هذه الطبقة تنشئ المباراة
 * بالمحرك الحقيقي وتحفظ صورتها العلنية وأيدي اللاعبين الخاصة فقط.
 */
import {
  BOT_XP_COMPLETED, BOT_XP_DAILY_CAP, BOT_XP_WINDOW_MS, BOT_XP_WIN, XP_WIN,
  COUNTDOWN_MS, MAX_PLAYERS, MIN_PLAYERS, ROOM_CODE_LETTERS, ROOM_IDLE_PLAYING_MS, ROOM_IDLE_WAITING_MS,
  ROOM_RETENTION_MS, ROOM_SWEEP_EVERY_MS,
} from './constants.ts';
import { BOT_NAMES, botLevelOf, isBotUid, levelForXp, makeBotUid } from './bot.ts';
import type { BotLevel } from './bot.ts';
import { createMatch } from './engine.ts';
import { coinRefs, coinsFor } from './wallet.ts';
import { CbError } from './types.ts';
import type { ActionResult, CardType, CbEvent, CbState, MatchResult, Rng } from './types.ts';
import type { CbStore, CbTx } from './store.ts';
import { privateRow, publicView } from './view.ts';
import type { PublicView } from './view.ts';

export type RoomStatus = 'waiting' | 'playing' | 'finished' | 'closed';

export interface CbRoom {
  code: string;
  hostUid: string;
  playerUids: string[];
  names: Record<string, string>;
  avatars: Record<string, number>;
  status: RoomStatus;
  ready: string[];
  /** موعد بدء المباراة (بتوقيت الخادم) أثناء العدّ، وإلا null. */
  startAt: number | null;
  matchId: string | null;
  matchNo: number;
  /** من شاركوا في المباراة الحالية/الأخيرة (لا يتغير بمغادرة الغرفة). */
  matchPlayers: string[];
  /** من طلبوا الإعادة في مرحلة «finished». */
  rematch: string[];
  createdAt: number;
  updatedAt: number;
  /** وقت الإغلاق الفعلي (يبدأ منه الاحتفاظ 7 أيام)، وإلا null. */
  closedAt: number | null;
}

export interface CbDeps {
  store: CbStore;
  randomInt: (n: number) => number;
  newId: () => string;
  now: () => number;
  /** يعطّل التنظيف الكسول التلقائي عند الإنشاء/الانضمام (للاختبار: يبقي الغرف المهجورة مفتوحة). */
  noSweep?: boolean;
}

/** ما يراه العميل عن غرفة: لا أسرار فيه. الصف الخاص (`me`) لصاحبه فقط. */
export interface RoomView {
  code: string;
  status: RoomStatus;
  hostUid: string;
  capacity: number;
  serverNow: number;
  startAt: number | null;
  countdownMs: number | null;
  players: { uid: string; name: string; avatar: number; ready: boolean; rematch: boolean; bot: BotLevel | null; cos?: { pic: string | null; frame: string | null; title: string | null } }[];
  /** غرفة ضد البوت (لاعب واحد + بوت): العميل يستدعي tick كل ثانية ليلعب البوت. */
  solo: boolean;
  matchId: string | null;
  matchNo: number;
  role: 'player' | 'spectator';
  match: PublicView | null;
  me: { hand: CardType[]; peek: CardType[] | null } | null;
}

const EXPIRED = Symbol('expired');

export function roomError(code: string, message: string, data?: Record<string, unknown>): CbError {
  return Object.assign(new CbError(code, message), data ? { data } : {});
}

export function cleanName(raw: unknown): string {
  const name = typeof raw === 'string'
    ? raw.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\u200b-\u200f]/g, '').trim()
    : '';
  if (!name || [...name].length > 20) throw roomError('bad-name', 'اكتب اسماً من 1 إلى 20 حرفاً');
  return name;
}

export const cleanAvatar = (raw: unknown): number => (Number.isInteger(raw) && (raw as number) >= 0 && (raw as number) <= 9 ? (raw as number) : 0);

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/** رمز الغرفة: حرف + 4 أرقام (مثل K4821). يقبل الأحرف الصغيرة والأرقام العربية/الفارسية. */
export function cleanCode(raw: unknown): string {
  const s = typeof raw === 'string'
    ? raw.trim().toUpperCase().replace(/[٠-٩۰-۹]/g, (d) => String(Math.max(ARABIC_DIGITS.indexOf(d), PERSIAN_DIGITS.indexOf(d))))
    : '';
  if (!/^[A-HJKMNP-Z]\d{4}$/.test(s)) throw roomError('bad-code', 'رمز الغرفة حرف وأربعة أرقام، مثل K4821');
  return s;
}

const roomPath = (code: string) => `cbRooms/${code}`;
const userPath = (uid: string) => `cbUser/${uid}`;
const matchPath = (id: string) => `cbMatches/${id}`;
const viewPath = (id: string) => `cbViews/${id}`;
const privPath = (id: string, uid: string) => `cbPrivate/${id}/${uid}`;
const xpPath = (id: string, uid: string) => `cbXp/${id}/${uid}`; // سجل الخبرة (دائم، لا يُنظَّف مع المباراة)
const BOT_AVATAR = 9; // صورة البوت (آخر صور الملف)
const endPath = (id: string) => `cbMatchEnds/${id}`; // وقت نهاية المباراة (يُكتب مرة واحدة)

export class CbRoomService {
  private rng: Rng;
  private lastSweep = -Infinity;
  constructor(private d: CbDeps) {
    this.rng = { int: (n) => this.d.randomInt(n) };
  }

  /** تنظيف كسول عند التواصل (إنشاء غرفة/انضمام): لا يوقف العملية الأصلية إن فشل. */
  async sweep(limit = 200): Promise<{ closed: number; rooms: number; matches: number }> {
    return this.d.store.sweep({
      now: this.d.now(), retentionMs: ROOM_RETENTION_MS, idleWaitingMs: ROOM_IDLE_WAITING_MS, idlePlayingMs: ROOM_IDLE_PLAYING_MS, limit,
    });
  }

  private async housekeeping(): Promise<void> {
    if (this.d.noSweep) return;
    const now = this.d.now();
    if (now - this.lastSweep < ROOM_SWEEP_EVERY_MS) return;
    this.lastSweep = now;
    try { await this.sweep(); } catch { /* تنظيف فقط؛ يُعاد في المرة القادمة */ }
  }

  /** وثيقة غرفة مغلقة (تُمسح الجاهزية والعدّ والإعادة، ويبدأ احتفاظ الأيام السبعة). */
  private closed(r: CbRoom, patch: Partial<CbRoom> = {}): CbRoom {
    const now = this.d.now();
    return { ...r, ...patch, status: 'closed', ready: [], startAt: null, rematch: [], updatedAt: now, closedAt: now };
  }

  /** مباراة لم تنتهِ وأُغلقت غرفتها: تُعدّ منتهية الآن (تبدأ منها مدة الاحتفاظ). */
  private endMatchRecord(tx: CbTx, r: CbRoom): void {
    if (r.status === 'playing' && r.matchId) tx.set(endPath(r.matchId), { endedAt: this.d.now() });
  }

  // ───────────── أدوات داخلية ─────────────

  private expired(r: CbRoom): boolean {
    const idle = r.status === 'playing' ? ROOM_IDLE_PLAYING_MS : ROOM_IDLE_WAITING_MS;
    return this.d.now() - r.updatedAt > idle;
  }

  /** تنفيذ معاملة؛ إن اكتُشف أن الغرفة مهجورة أُغلقت (وتُحفظ الكتابة) ثم يُرفع «لا غرفة» بعد الإتمام. */
  private async tx<T>(fn: (tx: CbTx) => Promise<T | typeof EXPIRED>): Promise<T> {
    const r = await this.d.store.run(fn);
    if (r === EXPIRED) throw roomError('no-room', 'الغرفة غير موجودة أو انتهت');
    return r as T;
  }

  /** يقرأ الغرفة؛ المهجورة (تنظيف كسول) تُغلق ويُرجَع EXPIRED، وعندها يجب إنهاء المعاملة فوراً. */
  private async load(tx: CbTx, code: string): Promise<CbRoom | typeof EXPIRED> {
    const r = await tx.get<CbRoom>(roomPath(code));
    if (!r || r.status === 'closed') throw roomError('no-room', 'الغرفة غير موجودة أو أُغلقت');
    if (this.expired(r)) {
      tx.set(roomPath(code), this.closed(r));
      this.endMatchRecord(tx, r);
      return EXPIRED;
    }
    return r;
  }

  /** غرفة المفتوحة التي يشغلها اللاعب فعلاً (مؤشره + عضويته). expired: مهجورة لم تُغلق بعد. */
  private async findOther(tx: CbTx, uid: string): Promise<{ room: CbRoom; expired: boolean } | null> {
    const ptr = await tx.get<{ code: string }>(userPath(uid));
    if (!ptr) return null;
    const r = await tx.get<CbRoom>(roomPath(ptr.code));
    if (!r || r.status === 'closed' || !r.playerUids.includes(uid)) return null;
    return { room: r, expired: this.expired(r) };
  }

  /**
   * خروج لاعب من غرفة مهجورة (لم تُغلق بعد) ليدخل غرفة جديدة: تُحذف عضويته فقط (المؤشر يستبدله المؤشر الجديد
   * في المعاملة نفسها)، وتبقى الغرفة القديمة لمن فيها (مع مضيف جديد إن لزم)، وتُغلق إن لم يبقَ أحد.
   * لا يبدأ شيئاً ولا يجدّد عمر الغرفة المهجورة.
   */
  private evict(tx: CbTx, old: CbRoom, uid: string): void {
    const remaining = old.playerUids.filter((p) => p !== uid);
    const { [uid]: _n, ...names } = old.names;
    const { [uid]: _a, ...avatars } = old.avatars;
    if (remaining.every(isBotUid)) { // لم يبقَ بشر (يشمل غرفة ضد البوت): تُغلق ويُحذف مؤشر البوت
      for (const b of remaining) tx.delete(userPath(b));
      tx.set(roomPath(old.code), this.closed(old, { playerUids: [], names: {}, avatars: {} }));
      this.endMatchRecord(tx, old);
      return;
    }
    tx.set(roomPath(old.code), {
      ...old, playerUids: remaining, names, avatars, hostUid: old.hostUid === uid ? remaining[0] : old.hostUid,
      ready: [], startAt: null, rematch: old.rematch.filter((p) => p !== uid),
    });
  }

  private member(r: CbRoom, uid: string): void {
    if (!r.playerUids.includes(uid)) throw roomError('not-member', 'لست عضواً في هذه الغرفة');
  }

  private async freeCode(tx: CbTx): Promise<{ code: string; reused: CbRoom | undefined }> {
    // 23 حرفاً × 10,000 رقماً = 230,000 رمز؛ نعيد استخدام رمز غرفة مغلقة أو مهجورة.
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = ROOM_CODE_LETTERS[this.d.randomInt(ROOM_CODE_LETTERS.length)];
      for (let i = 0; i < 4; i++) code += String(this.d.randomInt(10));
      const old = await tx.get<CbRoom>(roomPath(code));
      if (!old || old.status === 'closed' || this.expired(old)) return { code, reused: old };
    }
    throw roomError('busy', 'تعذّر توليد رمز، حاول مرة أخرى');
  }

  /** ينشئ المباراة بالمحرك الحقيقي (جلوس عشوائي) ويحفظ السرّي والعلني والخاص. يجب أن تسبقه كل القراءات. */
  private begin(tx: CbTx, room: CbRoom): CbRoom {
    const now = this.d.now();
    const id = (room.playerUids.some(isBotUid) ? 'bot-' : '') + this.d.newId(); // بادئة bot- تميّز مباريات البوت في سجل الخبرة
    const { state } = createMatch(room.playerUids, this.rng, now);
    state.seen = Object.fromEntries(room.playerUids.map((u) => [u, now])); // بداية الحضور: الجميع ظاهرون الآن
    tx.set(matchPath(id), { code: room.code, state, createdAt: now });
    tx.set(viewPath(id), { code: room.code, view: publicView(state) });
    for (const p of state.players) tx.set(privPath(id, p.uid), privateRow(state, p.uid));
    return {
      ...room, status: 'playing', matchId: id, matchNo: room.matchNo + 1, matchPlayers: [...room.playerUids],
      ready: [], startAt: null, rematch: [], updatedAt: now,
    };
  }

  // ───────────── العمليات ─────────────

  async createRoom(uid: string, rawName: unknown, opts: { avatar?: unknown } = {}): Promise<{ code: string }> {
    const name = cleanName(rawName);
    const avatar = cleanAvatar(opts.avatar);
    await this.housekeeping();
    return this.tx(async (tx) => {
      const other = await this.findOther(tx, uid);
      if (other && !other.expired) throw roomError('in-other-room', 'أنت في غرفة أخرى، غادرها أولاً', { code: other.room.code });
      const { code, reused } = await this.freeCode(tx);
      const now = this.d.now();
      const room: CbRoom = {
        code, hostUid: uid, playerUids: [uid], names: { [uid]: name }, avatars: { [uid]: avatar },
        status: 'waiting', ready: [], startAt: null, matchId: null, matchNo: 0, matchPlayers: [],
        rematch: [], createdAt: now, updatedAt: now, closedAt: null,
      };
      // غرفة مهجورة سيُعاد رمزها: تُنهى مباراتها غير المنتهية. وإن كان اللاعب فيها يخرج منها أولاً.
      if (reused && reused.status !== 'closed') this.endMatchRecord(tx, reused);
      if (other && other.room.code !== code) this.evict(tx, other.room, uid);
      tx.set(roomPath(code), room);
      tx.set(userPath(uid), { code });
      return { code };
    });
  }

  /**
   * غرفة ضد البوت: اللاعب + بوت واحد. صعوبة البوت من مجموع خبرة اللاعب في فجّرها (سهل/متوسط/صعب)
   * وتُحدَّد عند إنشاء الغرفة وتبقى لإعاداتها. البوت جاهز دائماً ويقبل الإعادة، ولا ينضم أحد إلى الغرفة.
   */
  async createBotRoom(uid: string, rawName: unknown, opts: { avatar?: unknown } = {}): Promise<{ code: string; level: BotLevel }> {
    const name = cleanName(rawName);
    const avatar = cleanAvatar(opts.avatar);
    await this.housekeeping();
    return this.tx(async (tx) => {
      const other = await this.findOther(tx, uid);
      if (other && !other.expired) throw roomError('in-other-room', 'أنت في غرفة أخرى، غادرها أولاً', { code: other.room.code });
      const { code, reused } = await this.freeCode(tx);
      const xp = await tx.get<{ total: number }>(`cbXpTotal/${uid}/0`);
      const level = levelForXp(xp?.total ?? 0);
      const bot = makeBotUid(level, this.rng);
      const now = this.d.now();
      const room: CbRoom = {
        code, hostUid: uid, playerUids: [uid, bot], names: { [uid]: name, [bot]: BOT_NAMES[level] },
        avatars: { [uid]: avatar, [bot]: BOT_AVATAR }, status: 'waiting', ready: [bot], startAt: null, matchId: null, matchNo: 0,
        matchPlayers: [], rematch: [], createdAt: now, updatedAt: now, closedAt: null,
      };
      if (reused && reused.status !== 'closed') this.endMatchRecord(tx, reused);
      if (other && other.room.code !== code) this.evict(tx, other.room, uid);
      tx.set(roomPath(code), room);
      tx.set(userPath(uid), { code });
      tx.set(userPath(bot), { code }); // قيد قاعدة البيانات: كل عضو في غرفة مفتوحة له مؤشر إليها
      return { code, level };
    });
  }

  async joinRoom(uid: string, rawName: unknown, rawCode: unknown, rawAvatar?: unknown): Promise<{ code: string }> {
    const code = cleanCode(rawCode);
    const name = cleanName(rawName);
    const avatar = cleanAvatar(rawAvatar);
    await this.housekeeping();
    return this.tx(async (tx) => {
      const room = await this.load(tx, code);
      if (room === EXPIRED) return EXPIRED;
      if (room.playerUids.includes(uid)) return { code }; // عودة عضو إلى غرفته
      if (room.playerUids.some(isBotUid)) throw roomError('room-full', 'هذه غرفة ضد البوت ولا ينضم إليها أحد');
      const other = await this.findOther(tx, uid);
      if (other && !other.expired) throw roomError('in-other-room', 'أنت في غرفة أخرى، غادرها أولاً', { code: other.room.code });
      if (room.status === 'playing') throw roomError('match-in-progress', 'المباراة جارية في هذه الغرفة');
      if (room.status === 'finished') throw roomError('room-busy', 'اللاعبون في مرحلة الإعادة، لا يمكن الانضمام الآن');
      if (room.playerUids.length >= MAX_PLAYERS) throw roomError('room-full', `الغرفة ممتلئة (${MAX_PLAYERS} لاعبين)`);
      if (other) this.evict(tx, other.room, uid); // يخرج من غرفته المهجورة ذرّياً مع دخول هذه
      tx.set(roomPath(code), {
        ...room,
        playerUids: [...room.playerUids, uid],
        names: { ...room.names, [uid]: name },
        avatars: { ...room.avatars, [uid]: avatar },
        ready: [], startAt: null, // قدوم لاعب جديد يلغي الجاهزية والعدّ (قرار 3)
        updatedAt: this.d.now(),
      });
      tx.set(userPath(uid), { code });
      return { code };
    });
  }

  async setReady(uid: string, rawCode: unknown, ready: unknown): Promise<{ startAt: number | null }> {
    const code = cleanCode(rawCode);
    if (typeof ready !== 'boolean') throw roomError('bad-request', 'قيمة الجاهزية غير صحيحة');
    return this.tx(async (tx) => {
      const room = await this.load(tx, code);
      if (room === EXPIRED) return EXPIRED;
      this.member(room, uid);
      if (room.status !== 'waiting') throw roomError('bad-state', 'لا يمكن تغيير الجاهزية الآن');
      if (room.playerUids.length < MIN_PLAYERS) throw roomError('not-enough-players', 'تحتاج لاعباً آخر على الأقل');
      const set = new Set(room.ready);
      if (ready) set.add(uid); else set.delete(uid);
      const next = room.playerUids.filter((p) => set.has(p));
      const all = next.length === room.playerUids.length;
      // العدّ لا يُعاد ضبطه إن كان جارياً ولم يتغير شيء
      const startAt = all ? (room.startAt ?? this.d.now() + COUNTDOWN_MS) : null;
      tx.set(roomPath(code), { ...room, ready: next, startAt, updatedAt: this.d.now() });
      return { startAt };
    });
  }

  /** يستدعيه أي عضو بعد انتهاء العدّ؛ يبدأ المباراة مرة واحدة فقط (تكرار الاستدعاء آمن). */
  async startMatch(uid: string, rawCode: unknown): Promise<{ matchId: string }> {
    const code = cleanCode(rawCode);
    return this.tx(async (tx) => {
      const room = await this.load(tx, code);
      if (room === EXPIRED) return EXPIRED;
      this.member(room, uid);
      if (room.status === 'playing' && room.matchId) return { matchId: room.matchId };
      if (room.status !== 'waiting') throw roomError('bad-state', 'لا يمكن بدء مباراة الآن');
      const all = room.playerUids.length >= MIN_PLAYERS && room.ready.length === room.playerUids.length;
      if (!all || room.startAt === null) throw roomError('not-ready', 'ليس كل اللاعبين جاهزين');
      if (this.d.now() < room.startAt) throw roomError('not-ready', 'لم ينتهِ العدّ التنازلي بعد');
      const next = this.begin(tx, room);
      tx.set(roomPath(code), next);
      return { matchId: next.matchId as string };
    });
  }

  async leaveRoom(uid: string, rawCode: unknown): Promise<{ closed: boolean; matchId: string | null }> {
    const code = cleanCode(rawCode);
    return this.tx(async (tx) => {
      const room = await this.load(tx, code);
      if (room === EXPIRED) return EXPIRED;
      this.member(room, uid);
      const view = room.status === 'playing' && room.matchId ? await tx.get<{ view: PublicView }>(viewPath(room.matchId)) : undefined;
      if (room.status === 'playing') {
        const me = view?.view.players.find((p) => p.uid === uid);
        if (!me || me.status === 'alive') throw roomError('match-in-progress', 'لا تغادر مباراة جارية: استخدم «انسحاب» داخل اللعبة');
      }
      const remaining = room.playerUids.filter((p) => p !== uid);
      const { [uid]: _n, ...names } = room.names;
      const { [uid]: _a, ...avatars } = room.avatars;
      const now = this.d.now();
      tx.delete(userPath(uid));
      if (remaining.every(isBotUid)) { // آخر إنسان غادر (يشمل الغرفة ضد البوت): تُغلق ويُحذف مؤشر البوت
        for (const b of remaining) tx.delete(userPath(b));
        tx.set(roomPath(code), this.closed(room, { playerUids: [], names: {}, avatars: {} }));
        this.endMatchRecord(tx, room);
        return { closed: true, matchId: null };
      }
      if (remaining.length === 0) {
        tx.set(roomPath(code), this.closed(room, { playerUids: [], names, avatars }));
        this.endMatchRecord(tx, room);
        return { closed: true, matchId: null };
      }
      const base: CbRoom = {
        ...room, playerUids: remaining, names, avatars, hostUid: room.hostUid === uid ? remaining[0] : room.hostUid, updatedAt: now,
      };
      if (room.status === 'waiting') {
        // المغادرة تلغي العدّ والجاهزية: على من بقي تأكيد جاهزيته من جديد
        tx.set(roomPath(code), { ...base, ready: [], startAt: null });
        return { closed: false, matchId: null };
      }
      if (room.status === 'playing') {
        tx.set(roomPath(code), base); // متفرج غادر؛ المباراة تتبع خدمة اللعب
        return { closed: false, matchId: null };
      }
      // finished: مرحلة الإعادة
      const rematch = room.rematch.filter((p) => p !== uid);
      if (remaining.length < MIN_PLAYERS) {
        tx.set(roomPath(code), { ...base, status: 'waiting', ready: [], startAt: null, rematch: [] });
        return { closed: false, matchId: null };
      }
      if (rematch.length === remaining.length) {
        const next = this.begin(tx, { ...base, rematch });
        tx.set(roomPath(code), next);
        return { closed: false, matchId: next.matchId };
      }
      tx.set(roomPath(code), { ...base, rematch });
      return { closed: false, matchId: null };
    });
  }

  /** طلب إعادة المباراة (أو سحب الطلب). تبدأ فور أن يطلبها كل من بقي في الغرفة. */
  async requestRematch(uid: string, rawCode: unknown, want: unknown = true): Promise<{ started: boolean; matchId: string | null }> {
    const code = cleanCode(rawCode);
    if (typeof want !== 'boolean') throw roomError('bad-request', 'قيمة غير صحيحة');
    return this.tx(async (tx) => {
      const room = await this.load(tx, code);
      if (room === EXPIRED) return EXPIRED;
      this.member(room, uid);
      if (room.status !== 'finished') throw roomError('bad-state', 'الإعادة متاحة بعد نهاية المباراة فقط');
      const set = new Set([...room.rematch, ...room.playerUids.filter(isBotUid)]); // البوت يقبل الإعادة دائماً
      if (want) set.add(uid); else set.delete(uid);
      const rematch = room.playerUids.filter((p) => set.has(p));
      const now = this.d.now();
      if (room.playerUids.length >= MIN_PLAYERS && rematch.length === room.playerUids.length) {
        const next = this.begin(tx, { ...room, rematch });
        tx.set(roomPath(code), next);
        return { started: true, matchId: next.matchId };
      }
      tx.set(roomPath(code), { ...room, rematch, updatedAt: now });
      return { started: false, matchId: null };
    });
  }

  /** يستدعيه مسار اللعب عند انتهاء المباراة: تنتقل الغرفة إلى مرحلة الإعادة. تكراره آمن. */
  async onMatchEnded(rawCode: unknown): Promise<{ changed: boolean }> {
    const code = cleanCode(rawCode);
    return this.tx(async (tx) => {
      const room = await this.load(tx, code);
      if (room === EXPIRED) return EXPIRED;
      if (room.status !== 'playing' || !room.matchId) return { changed: false };
      const v = await tx.get<{ view: PublicView }>(viewPath(room.matchId));
      if (!v || v.view.phase !== 'ended') return { changed: false };
      tx.set(roomPath(code), { ...room, status: 'finished', ready: [], startAt: null, rematch: [], updatedAt: this.d.now() });
      tx.set(endPath(room.matchId), { endedAt: this.d.now() });
      return { changed: true };
    });
  }

  /**
   * غرفة اللاعب الحالية (للعودة بعد إعادة تحميل الصفحة): من مؤشره وعضويته الفعلية، وبلا إحياء غرفة مهجورة.
   * قراءة فقط: لا تكتب شيئاً.
   */
  async currentRoom(uid: string): Promise<{ code: string | null }> {
    return this.d.store.run(async (tx) => {
      const other = await this.findOther(tx, uid);
      return { code: other && !other.expired ? other.room.code : null };
    });
  }

  /**
   * تنفيذ تغيير على المباراة الجارية في معاملة واحدة مع الغرفة: يقرأ الحالة السرّية، يستدعي fn،
   * ثم يكتب الحالة والصورة العلنية وأيدي اللاعبين، وإن انتهت المباراة تنتقل الغرفة إلى «finished»
   * ويُسجَّل وقت النهاية في المعاملة نفسها. fn تعيد null إن لم يتغير شيء (فلا كتابة ولا تجديد لعمر الغرفة).
   * أي استثناء من fn يلغي المعاملة كلها.
   */
  async mutateMatch(
    uid: string, rawCode: unknown,
    fn: (state: CbState, now: number, rng: Rng) => ActionResult | null,
  ): Promise<{ changed: boolean; events: CbEvent[]; ended: boolean }> {
    const code = cleanCode(rawCode);
    return this.tx(async (tx) => {
      const room = await this.load(tx, code);
      if (room === EXPIRED) return EXPIRED;
      this.member(room, uid);
      if (room.status !== 'playing' || !room.matchId) throw roomError('bad-state', 'لا توجد مباراة جارية في الغرفة');
      const id = room.matchId;
      const m = await tx.get<{ code: string; state: CbState; createdAt: number }>(matchPath(id));
      if (!m) throw roomError('no-match', 'المباراة غير موجودة');
      const now = this.d.now();
      const r = fn(m.state, now, this.rng);
      if (!r || (r.events.length === 0 && JSON.stringify(r.state) === JSON.stringify(m.state))) {
        return { changed: false, events: [], ended: m.state.phase === 'ended' };
      }
      let next = r.state;
      // مباراة ضد البوت انتهت للتو: خبرة مخفّضة بسقف يومي (تُقرأ المجاميع قبل أي كتابة)
      if (next.phase === 'ended' && m.state.phase !== 'ended' && next.result?.status === 'won' && next.players.some((p) => isBotUid(p.uid))) {
        const used: Record<string, number> = {};
        for (const p of next.players) {
          if (!isBotUid(p.uid)) used[p.uid] = (await tx.get<{ bot: number }>(`cbXpTotal/${p.uid}/${now - BOT_XP_WINDOW_MS}`))?.bot ?? 0;
        }
        next = { ...next, result: botXpResult(next.result, used) };
      }
      tx.set(matchPath(id), { ...m, state: next });
      // لا نكتب الصورة العلنية وصفوف الأيدي إلا إن تغيّرت فعلاً (النبضات تغيّر آخر ظهور فقط)
      const viewChanged = JSON.stringify(publicView(m.state)) !== JSON.stringify(publicView(next));
      if (viewChanged) tx.set(viewPath(id), { code, view: publicView(next) });
      for (const p of next.players) {
        const row = privateRow(next, p.uid);
        if (JSON.stringify(row) !== JSON.stringify(privateRow(m.state, p.uid))) tx.set(privPath(id, p.uid), row);
      }
      const ended = next.phase === 'ended';
      if (ended) {
        tx.set(roomPath(code), { ...room, status: 'finished', ready: [], startAt: null, rematch: [], updatedAt: now });
        tx.set(endPath(id), { endedAt: now });
        // سجل الخبرة: مباراة فاز بها أحد فقط (الملغاة بلا خبرة). المفتاح (مباراة، لاعب) يمنع التكرار.
        if (next.result && next.result.status === 'won') {
          for (const [uid2, o] of Object.entries(next.result.outcomes)) {
            if (o.result === 'void' || isBotUid(uid2)) continue;
            tx.set(xpPath(id, uid2), { code, matchNo: room.matchNo, xp: o.xp, result: o.result, withdrew: o.withdrew, at: now });
            // العملات (31 ديسمبر): بنفس شروط الأهلية، وبالأرقام الكاملة حتى ضد البوت (سقف الخبرة اليومي لا يمسّها)
            const coins = coinsFor(o, next.result.xpEligible);
            if (coins > 0) tx.set(`cbCoin/${uid2}/${coinRefs.match(id)}`, { amount: coins, at: now });
          }
        }
      } else if (viewChanged) {
        tx.set(roomPath(code), { ...room, updatedAt: now });
      }
      return { changed: true, events: r.events, ended };
    });
  }

  /** نبضة حضور بسيطة: تمنع تنظيف غرفة ما زال أصحابها فيها. */
  async touch(uid: string, rawCode: unknown): Promise<void> {
    const code = cleanCode(rawCode);
    await this.tx(async (tx) => {
      const room = await this.load(tx, code);
      if (room === EXPIRED) return EXPIRED;
      this.member(room, uid);
      tx.set(roomPath(code), { ...room, updatedAt: this.d.now() });
      return undefined;
    });
  }

  /** ما يراه عضو في الغرفة: لاعب (صورة علنية + يده ولمحته) أو متفرج مُقصى (الصورة العلنية فقط). */
  async getRoomView(uid: string, rawCode: unknown): Promise<RoomView> {
    const code = cleanCode(rawCode);
    return this.tx(async (tx) => {
      const room = await this.load(tx, code);
      if (room === EXPIRED) return EXPIRED;
      this.member(room, uid);
      const id = room.matchId;
      const v = id && (room.status === 'playing' || room.status === 'finished') ? await tx.get<{ view: PublicView }>(viewPath(id)) : undefined;
      const mine = v?.view.players.find((p) => p.uid === uid);
      const spectator = room.status === 'playing' && !!mine && mine.status !== 'alive';
      const priv = id && v && room.status === 'playing' && mine && !spectator ? await tx.get<{ hand: CardType[]; peek: CardType[] | null }>(privPath(id, uid)) : undefined;
      const now = this.d.now();
      // مظاهر اللاعبين الشكلية (صورة/إطار/لقب) يراها كل أعضاء الغرفة؛ البوت بلا مظاهر
      const cos: Record<string, { pic: string | null; frame: string | null; title: string | null }> = {};
      for (const p of room.playerUids) {
        if (isBotUid(p)) continue;
        const c = await tx.get<{ pic: string | null; frame: string | null; title: string | null }>(`cbCos/${p}`);
        if (c) cos[p] = c;
      }
      return {
        code, status: room.status, hostUid: room.hostUid, capacity: MAX_PLAYERS, serverNow: now,
        startAt: room.startAt, countdownMs: room.startAt === null ? null : Math.max(0, room.startAt - now),
        players: room.playerUids.map((p) => ({
          uid: p, name: room.names[p], avatar: room.avatars[p] ?? 0, ready: room.ready.includes(p), rematch: room.rematch.includes(p) || (room.status === 'finished' && isBotUid(p)),
          bot: botLevelOf(p), ...(cos[p] ? { cos: cos[p] } : {}),
        })),
        solo: room.playerUids.some(isBotUid),
        matchId: id, matchNo: room.matchNo,
        role: spectator ? 'spectator' : 'player',
        match: v ? v.view : null,
        me: priv ? { hand: priv.hand, peek: priv.peek } : null,
      } satisfies RoomView;
    });
  }
}

/**
 * خبرة المباراة ضد البوت: نصف القيمة (الفوز 10، الإكمال 2، الانسحاب 0)، والبوت بلا خبرة،
 * وما يضاف للاعب لا يتجاوز ما تبقى من سقفه اليومي (آخر 24 ساعة).
 */
export function botXpResult(res: MatchResult, usedToday: Record<string, number>): MatchResult {
  const outcomes: MatchResult['outcomes'] = {};
  for (const [uid, o] of Object.entries(res.outcomes)) {
    if (isBotUid(uid)) { outcomes[uid] = { ...o, xp: 0 }; continue; }
    const half = o.xp === 0 ? 0 : o.xp >= XP_WIN ? BOT_XP_WIN : BOT_XP_COMPLETED;
    outcomes[uid] = { ...o, xp: Math.min(half, Math.max(0, BOT_XP_DAILY_CAP - (usedToday[uid] ?? 0))) };
  }
  return { ...res, outcomes };
}
