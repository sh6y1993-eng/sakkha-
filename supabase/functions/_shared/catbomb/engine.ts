/**
 * محرك «قنبلة القط» — دوال نقية (بلا قاعدة بيانات ولا ساعة ولا عشوائية داخلية).
 * الوقت (`now` بالمللي ثانية) والعشوائية (`rng`) يُمرَّران من الخارج.
 * مرجع القواعد: وثيقة قنبلة القط V1.3. هذا الملف لا يستورد شيئاً من محرك صكّها.
 */
import {
  CONSECUTIVE_TIMEOUTS_TO_WITHDRAW, MAX_PLAYERS, MAX_TURNS_OWED, MIN_PLAYERS, NOPE_WINDOW_MS,
  REINSERT_MS, VOID_ALL_OFFLINE_MS, XP_COMPLETED, XP_WIN,
} from './constants.ts';
import { deal, shuffle } from './deck.ts';
import { clockDeadline, freeze, freshClock, resume, turnDue } from './timers.ts';
import { CbError } from './types.ts';
import type {
  ActionCardType, ActionResult, CardType, CbAction, CbEvent, CbPlayer, CbPrivate, CbState, PlayerOutcome, Rng, WithdrawKind,
} from './types.ts';

interface Ctx {
  s: CbState;
  events: CbEvent[];
  priv: CbPrivate[];
  rng: Rng;
}

const ACTION_CARDS: readonly ActionCardType[] = ['attack', 'skip', 'shuffle', 'peek'];

// ───────────────────────── أدوات مساعدة ─────────────────────────

export function playerOf(s: CbState, uid: string): CbPlayer | undefined {
  return s.players.find((p) => p.uid === uid);
}
export function aliveCount(s: CbState): number {
  return s.players.filter((p) => p.status === 'alive').length;
}
export function activePlayer(s: CbState): CbPlayer {
  return s.players[s.turn.seat];
}
function nextAliveSeat(s: CbState, seat: number): number {
  for (let i = 1; i <= s.n; i++) {
    const q = (seat + i) % s.n;
    if (s.players[q].status === 'alive') return q;
  }
  return seat;
}
function removeOne(arr: CardType[], card: CardType): boolean {
  const i = arr.indexOf(card);
  if (i < 0) return false;
  arr.splice(i, 1);
  return true;
}
function must(cond: unknown, code: string, msg: string): asserts cond {
  if (!cond) throw new CbError(code, msg);
}

// ───────────────────────── إنشاء المباراة ─────────────────────────

/** إنشاء مباراة: جلوس عشوائي، توزيع، والأول يلعب دوراً واحداً. */
export function createMatch(uids: readonly string[], rng: Rng, now: number): { state: CbState; events: CbEvent[] } {
  must(uids.length >= MIN_PLAYERS && uids.length <= MAX_PLAYERS, 'bad_players', 'عدد اللاعبين غير صالح');
  must(new Set(uids).size === uids.length, 'bad_players', 'لاعب مكرر');
  const seats = shuffle(uids, rng);
  const { hands, deck } = deal(seats.length, rng);
  const s: CbState = {
    v: 1,
    n: seats.length,
    players: seats.map((uid, seat) => ({
      uid, seat, status: 'alive', hand: hands[seat], timeouts: 0, offlineSince: null, exitIndex: null, peek: null,
    })),
    deck,
    discard: [],
    phase: 'turn',
    turn: { seat: 0, owed: 1 },
    clock: freshClock(now),
    window: null,
    reinsert: null,
    pendingBomb: false,
    allOfflineSince: null,
    explodedBombs: 0,
    removedBombs: 0,
    bombEliminations: 0,
    exits: [],
    withdrawals: [],
    turnNo: 0,
    result: null,
  };
  return { state: s, events: [{ t: 'start', seats, firstUid: seats[0] }] };
}

// ───────────────────────── الدور ─────────────────────────

function startTurn(c: Ctx, seat: number, owed: number, at: number): void {
  const s = c.s;
  s.turn = { seat, owed };
  s.phase = 'turn';
  s.window = null;
  s.clock = freshClock(at);
  c.events.push({ t: 'turn', uid: s.players[seat].uid, owed });
}

function nextTurn(c: Ctx, fromSeat: number, at: number): void {
  startTurn(c, nextAliveSeat(c.s, fromSeat), 1, at);
}

/** انتهت خطوة دور واحدة لصاحب الدور: يكمل أدواره المستحقّة أو ينتقل. */
function stepDone(c: Ctx, at: number): void {
  const s = c.s;
  s.turnNo++;
  if (s.turn.owed > 0) startTurn(c, s.turn.seat, s.turn.owed, at);
  else nextTurn(c, s.turn.seat, at);
}

function endMatch(c: Ctx, winner: string | null, status: 'won' | 'void', voidReason?: 'all_offline' | 'engine_error'): void {
  const s = c.s;
  s.phase = 'ended';
  s.window = null;
  s.reinsert = null;
  s.allOfflineSince = null;
  for (const p of s.players) p.peek = null;
  // قرار V1.3: لا XP للفائز إن انسحب كل الخصوم دون أي إقصاء بقنبلة.
  const xpEligible = status === 'won' && s.bombEliminations >= 1;
  const outcomes: Record<string, PlayerOutcome> = {};
  for (const p of s.players) {
    const withdrew = p.status === 'withdrawn';
    if (status === 'void') outcomes[p.uid] = { result: 'void', xp: 0, withdrew: false };
    else if (p.uid === winner) outcomes[p.uid] = { result: 'win', xp: xpEligible ? XP_WIN : 0, withdrew: false };
    // V1.4: من أكمل المباراة (خرج بقنبلة) 5، والمنسحب 0 ويُسجَّل عليه خسارة
    else outcomes[p.uid] = { result: 'loss', xp: withdrew ? 0 : XP_COMPLETED, withdrew };
  }
  s.result = { status, winner, outcomes, ...(voidReason ? { voidReason } : {}), xpEligible };
  c.events.push({ t: 'end', status, winner });
}

function checkWinner(c: Ctx): boolean {
  const alive = c.s.players.filter((p) => p.status === 'alive');
  if (alive.length === 1) {
    endMatch(c, alive[0].uid, 'won');
    return true;
  }
  return false;
}

// ───────────────────────── السحب والقنبلة ─────────────────────────

function doDraw(c: Ctx, p: CbPlayer, at: number, forced: boolean): void {
  const s = c.s;
  const card = s.deck.shift();
  if (card === undefined) {
    // مبدأ القنابل يمنع هذا نظرياً؛ إن حدث فهو خلل برمجي: مباراة لاغية (القسم 9).
    endMatch(c, null, 'void', 'engine_error');
    return;
  }
  c.events.push({ t: 'draw', uid: p.uid, ...(forced ? { forced: true } : {}) });
  for (const q of s.players) if (q.peek) q.peek = q.peek.length > 1 ? q.peek.slice(1) : null; // نتيجة لمحة تُقصّ بسحب أعلى بطاقة
  s.turn.owed--;
  if (card !== 'bomb') {
    p.hand.push(card);
    stepDone(c, at);
    return;
  }
  c.events.push({ t: 'bomb', uid: p.uid });
  s.turnNo++; // السحبة تُنهي خطوة دور حتى لو تأخّر إكمال الأدوار
  if (removeOne(p.hand, 'defuse')) {
    s.discard.push('defuse');
    c.events.push({ t: 'defuse', uid: p.uid });
    s.pendingBomb = true;
    s.phase = 'reinsert';
    s.reinsert = { uid: p.uid, endsAt: at + REINSERT_MS };
    s.clock = freeze(s.clock, at);
    return;
  }
  // انفجار: تُرمى اليد علناً، وتسقط الأدوار المستحقّة، ويبدأ التالي بدور واحد.
  s.discard.push(...p.hand);
  p.hand = [];
  p.peek = null;
  p.status = 'bomb';
  s.exits.push(p.uid);
  p.exitIndex = s.exits.length;
  s.explodedBombs++;
  s.bombEliminations++;
  s.turn.owed = 0;
  c.events.push({ t: 'exploded', uid: p.uid });
  if (checkWinner(c)) return;
  nextTurn(c, p.seat, at);
}

function insertPendingBomb(c: Ctx, position: number): void {
  const s = c.s;
  s.deck.splice(position - 1, 0, 'bomb');
  for (const q of s.players) q.peek = null; // إعادة القنبلة تبطل أي لمحة
  s.pendingBomb = false;
  s.reinsert = null;
}

function afterReinsert(c: Ctx, at: number): void {
  const s = c.s;
  if (s.turn.owed > 0) startTurn(c, s.turn.seat, s.turn.owed, at);
  else nextTurn(c, s.turn.seat, at);
}

// ───────────────────────── نافذة الرد ─────────────────────────

function lastOwner(s: CbState): string {
  const w = s.window!;
  return w.nopes.length ? w.nopes[w.nopes.length - 1] : w.base.uid;
}

function closeWindow(c: Ctx, at: number): void {
  const s = c.s;
  const w = s.window!;
  const cancelled = w.nopes.length % 2 === 1; // عدد فردي = البطاقة الأصلية ملغاة
  s.window = null;
  c.events.push({ t: 'window_closed', cancelled });
  const owner = playerOf(s, w.base.uid)!;
  const ownerAlive = owner.status === 'alive';
  let moved = false;

  if (!cancelled) {
    switch (w.base.kind) {
      case 'attack': {
        const owed = ownerAlive ? s.turn.owed : 1; // انسحب صاحبها أثناء النافذة: تسقط أدواره، يُحتسب دوره الأساسي فقط
        const tseat = nextAliveSeat(s, owner.seat);
        const give = Math.min(MAX_TURNS_OWED, owed + 1); // 2 + (owed − 1)
        s.turn.owed = 0;
        s.turnNo++;
        c.events.push({ t: 'attack', uid: owner.uid, target: s.players[tseat].uid, turns: give });
        startTurn(c, tseat, give, at);
        moved = true;
        break;
      }
      case 'skip': {
        c.events.push({ t: 'skip', uid: owner.uid });
        if (ownerAlive) {
          s.turn.owed--;
          stepDone(c, at);
          moved = true;
        }
        break;
      }
      case 'shuffle':
        s.deck = shuffle(s.deck, c.rng);
        for (const q of s.players) q.peek = null; // الخلط يبطل أي لمحة
        c.events.push({ t: 'shuffle', uid: owner.uid });
        break;
      case 'peek':
        c.events.push({ t: 'peek', uid: owner.uid });
        if (ownerAlive) owner.peek = s.deck.slice(0, 3); // تخزين مؤقت خاص بصاحب البطاقة (صفّه الخاص فقط)
        break;
      case 'pair': {
        const target = playerOf(s, w.base.target!);
        if (ownerAlive && target && target.status === 'alive' && target.hand.length > 0) {
          const card = target.hand.splice(c.rng.int(target.hand.length), 1)[0];
          owner.hand.push(card);
          c.events.push({ t: 'steal', uid: owner.uid, from: target.uid });
          c.priv.push({ to: owner.uid, kind: 'stolen', card, from: target.uid });
          c.priv.push({ to: target.uid, kind: 'lost', card, by: owner.uid });
        } else {
          c.events.push({ t: 'steal_failed', uid: owner.uid, from: w.base.target! });
        }
        break;
      }
    }
  }
  if (moved || s.phase === 'ended') return;
  if (ownerAlive) {
    s.clock = resume(s.clock, at); // max(R, 5s) مرة واحدة في الدور
    s.phase = 'turn';
  } else {
    nextTurn(c, owner.seat, at);
  }
}

// ───────────────────────── الانسحاب ─────────────────────────

function withdraw(c: Ctx, p: CbPlayer, kind: WithdrawKind, at: number): void {
  const s = c.s;
  const wasActive = s.turn.seat === p.seat;
  c.events.push({ t: 'withdrew', uid: p.uid, kind });
  s.withdrawals.push({
    uid: p.uid, kind, turnNo: s.turnNo, afterBombElimination: s.bombEliminations > 0, at,
  });
  p.status = 'withdrawn';
  s.exits.push(p.uid);
  p.exitIndex = s.exits.length;
  s.discard.push(...p.hand); // تُرمى اليد علناً
  p.hand = [];
  p.peek = null;
  const hadPending = s.phase === 'reinsert' && s.reinsert?.uid === p.uid;
  if (hadPending) {
    // القنبلة المعادة بانتظار الإدراج تُدرَج أولاً بموضع عشوائي
    insertPendingBomb(c, 1 + c.rng.int(s.deck.length + 1));
    c.events.push({ t: 'reinserted', uid: p.uid, forced: true });
  }
  if (wasActive) s.turn.owed = 0; // الأدوار المستحقّة تسقط ولا تنتقل لأحد
  if (checkWinner(c)) return;
  // حذف قنبلة عشوائية سراً ليبقى عدد القنابل = الأحياء − 1
  const bombIdx: number[] = [];
  s.deck.forEach((card, i) => card === 'bomb' && bombIdx.push(i));
  if (bombIdx.length === 0) {
    endMatch(c, null, 'void', 'engine_error');
    return;
  }
  s.deck.splice(bombIdx[c.rng.int(bombIdx.length)], 1);
  for (const q of s.players) q.peek = null; // الحذف السري قد يغيّر ما رآه اللاعب
  s.removedBombs++;
  if (wasActive && s.phase !== 'window') nextTurn(c, p.seat, at);
  // أثناء نافذة الرد: تتبع البطاقة مسارها الطبيعي ثم يمرّر closeWindow الدور
}

// ───────────────────────── حسم المهل (كسول) ─────────────────────────

type Due =
  | { at: number; kind: 'void' }
  | { at: number; kind: 'window' }
  | { at: number; kind: 'reinsert' }
  | { at: number; kind: 'turn' };

function nextDue(s: CbState): Due | null {
  if (s.phase === 'ended') return null;
  // V1.4: عند انقطاع كل الأحياء معاً تُعلَّق كل الإجراءات التلقائية ويبقى مؤقت الإلغاء (60 ث) وحده.
  if (s.allOfflineSince !== null) return { at: s.allOfflineSince + VOID_ALL_OFFLINE_MS, kind: 'void' };
  const cands: Due[] = [];
  if (s.phase === 'window' && s.window) cands.push({ at: s.window.endsAt, kind: 'window' });
  if (s.phase === 'reinsert' && s.reinsert) cands.push({ at: s.reinsert.endsAt, kind: 'reinsert' });
  if (s.phase === 'turn') {
    const d = turnDue(s.clock, activePlayer(s));
    if (d) cands.push({ at: d.at, kind: 'turn' });
  }
  if (!cands.length) return null;
  return cands.reduce((a, b) => (b.at < a.at ? b : a));
}

/**
 * يحدّث حالة «الجميع منقطعون»: عند بدئها تُسجَّل بدايتها، وعند عودة أي لاعب تُزاح كل المواعيد المطلقة
 * (مؤقت الدور، النافذة، الإعادة) بقدر مدة التعليق فلا يخسر أحد وقتاً بسبب انقطاع الجميع.
 */
function normalizeOffline(c: Ctx, at: number): void {
  const s = c.s;
  if (s.phase === 'ended') return;
  const alive = s.players.filter((p) => p.status === 'alive');
  const all = alive.length > 0 && alive.every((p) => p.offlineSince !== null);
  if (all && s.allOfflineSince === null) {
    s.allOfflineSince = at;
  } else if (!all && s.allOfflineSince !== null) {
    const d = Math.max(0, at - s.allOfflineSince);
    if (s.clock.runningSince !== null) s.clock.runningSince += d;
    if (s.window) s.window.endsAt += d;
    if (s.reinsert) s.reinsert.endsAt += d;
    for (const p of alive) if (p.offlineSince !== null) p.offlineSince += d; // يبقى لكل منقطع ما تبقى من مهلته وقت التعليق
    s.allOfflineSince = null;
  }
}

/** موعد أقرب مهلة (للعميل/الخدمة لجدولة `tick`) أو null. */
export function nextDeadline(s: CbState): number | null {
  return nextDue(s)?.at ?? null;
}

function settle(c: Ctx, now: number): void {
  for (let guard = 0; guard < 200; guard++) {
    const due = nextDue(c.s);
    if (!due || due.at > now) return;
    const s = c.s;
    switch (due.kind) {
      case 'void':
        endMatch(c, null, 'void', 'all_offline');
        break;
      case 'window':
        closeWindow(c, due.at);
        break;
      case 'reinsert': {
        const p = playerOf(s, s.reinsert!.uid)!;
        insertPendingBomb(c, 1 + c.rng.int(s.deck.length + 1));
        c.events.push({ t: 'reinserted', uid: p.uid, forced: true });
        if (p.offlineSince !== null) {
          p.timeouts++; // انقطاع أثناء الإعادة: تُحسب مهلة واحدة
          c.events.push({ t: 'timeout', uid: p.uid });
        }
        afterReinsert(c, due.at);
        if (p.status === 'alive' && p.timeouts >= CONSECUTIVE_TIMEOUTS_TO_WITHDRAW) withdraw(c, p, 'auto', due.at);
        break;
      }
      case 'turn': {
        const p = activePlayer(s);
        p.timeouts++;
        c.events.push({ t: 'timeout', uid: p.uid });
        doDraw(c, p, due.at, true);
        if (c.s.phase !== 'ended' && p.status === 'alive' && p.timeouts >= CONSECUTIVE_TIMEOUTS_TO_WITHDRAW) {
          withdraw(c, p, 'auto', due.at);
        }
        break;
      }
    }
    normalizeOffline(c, due.at);
  }
  throw new CbError('settle_loop', 'حلقة حسم المهل لم تنتهِ');
}

// ───────────────────────── واجهة المحرك ─────────────────────────

function run(state: CbState, rng: Rng, now: number, fn: (c: Ctx) => void): ActionResult {
  const c: Ctx = { s: structuredClone(state), events: [], priv: [], rng };
  fn(c);
  normalizeOffline(c, now);
  return { state: c.s, events: c.events, private: c.priv };
}

/** حسم أي مهلة منتهية حتى `now` (يستدعيها أي لاعب متصل بعد الموعد؛ الخادم يرفض ما قبل الموعد بحكم عدم وجود مستحق). */
export function tick(state: CbState, now: number, rng: Rng): ActionResult {
  return run(state, rng, now, (c) => settle(c, now));
}

/**
 * تسجيل انقطاع/عودة لاعب (الخدمة تستنتجه من نبضات الحضور). يحسم أولاً أي مهلة مستحقة حتى `now`.
 * عدّاد المهلات لا يتغير بالعودة. إن كان كل الأحياء منقطعين فالإجراءات التلقائية معلَّقة حتى العودة أو 60 ث.
 */
export function setOffline(state: CbState, uid: string, now: number, offline: boolean, rng: Rng): ActionResult {
  return run(state, rng, now, (c) => {
    settle(c, now);
    const p = playerOf(c.s, uid);
    if (!p || p.status !== 'alive' || c.s.phase === 'ended') return;
    if (offline) p.offlineSince ??= now;
    else p.offlineSince = null;
  });
}

/** تنفيذ حركة لاعب. يحسم أولاً أي مهلة منتهية، فيُرفض كل طلب يصل بعد النفاد. */
export function applyAction(state: CbState, action: CbAction, now: number, rng: Rng): ActionResult {
  return run(state, rng, now, (c) => {
    settle(c, now);
    const s = c.s;
    must(s.phase !== 'ended', 'ended', 'المباراة انتهت');
    const p = playerOf(s, action.uid);
    must(p, 'not_in_match', 'لست في هذه المباراة');
    must(p.status === 'alive', 'not_alive', 'لم تعد في اللعب');

    switch (action.type) {
      case 'withdraw':
        withdraw(c, p, 'manual', now);
        return;

      case 'play': {
        must(s.phase === 'turn', 'bad_phase', 'لا يمكن اللعب الآن');
        must(s.turn.seat === p.seat, 'not_your_turn', 'ليس دورك');
        must(ACTION_CARDS.includes(action.card), 'bad_card', 'بطاقة غير صالحة');
        must(removeOne(p.hand, action.card), 'no_card', 'البطاقة ليست في يدك');
        p.timeouts = 0;
        s.discard.push(action.card);
        c.events.push({ t: 'play', uid: p.uid, card: action.card });
        openWindow(c, p, action.card, [action.card], null, now);
        return;
      }

      case 'pair': {
        must(s.phase === 'turn', 'bad_phase', 'لا يمكن اللعب الآن');
        must(s.turn.seat === p.seat, 'not_your_turn', 'ليس دورك');
        const target = playerOf(s, action.target);
        must(target && target.status === 'alive' && target.uid !== p.uid, 'bad_target', 'هدف غير صالح');
        must(target.hand.length > 0, 'bad_target', 'يد الهدف فارغة');
        must(p.hand.filter((x) => x === action.cat).length >= 2, 'no_pair', 'لا تملك زوجاً متطابقاً');
        removeOne(p.hand, action.cat);
        removeOne(p.hand, action.cat);
        p.timeouts = 0;
        s.discard.push(action.cat, action.cat);
        c.events.push({ t: 'pair', uid: p.uid, cat: action.cat, target: target.uid });
        openWindow(c, p, 'pair', [action.cat, action.cat], target.uid, now);
        return;
      }

      case 'nope': {
        must(s.phase === 'window' && s.window, 'bad_phase', 'لا توجد نافذة رد');
        must(lastOwner(s) !== p.uid, 'own_card', 'لا يمكنك الرد على بطاقتك');
        must(action.chainLen === 1 + s.window.nopes.length, 'stale_chain', 'تغيّرت السلسلة، أعد المحاولة');
        must(removeOne(p.hand, 'nope'), 'no_card', 'لا تملك «اهدا على نفسك»');
        p.timeouts = 0;
        s.discard.push('nope');
        s.window.nopes.push(p.uid);
        s.window.endsAt = now + NOPE_WINDOW_MS; // تتجدد 4 ثوانٍ مع كل بطاقة جديدة
        c.events.push({ t: 'nope', uid: p.uid });
        return;
      }

      case 'draw': {
        must(s.phase === 'turn', 'bad_phase', 'لا يمكن السحب الآن');
        must(s.turn.seat === p.seat, 'not_your_turn', 'ليس دورك');
        p.timeouts = 0;
        doDraw(c, p, now, false);
        return;
      }

      case 'reinsert': {
        must(s.phase === 'reinsert' && s.reinsert, 'bad_phase', 'لا توجد إعادة قنبلة');
        must(s.reinsert.uid === p.uid, 'not_your_turn', 'ليست قنبلتك');
        must(
          Number.isInteger(action.position) && action.position >= 1 && action.position <= s.deck.length + 1,
          'bad_position', 'موضع خارج المدى',
        );
        p.timeouts = 0;
        insertPendingBomb(c, action.position);
        c.events.push({ t: 'reinserted', uid: p.uid }); // لا رقم ولا موضع في أي حدث علني
        afterReinsert(c, now);
        return;
      }
    }
  });
}

function openWindow(
  c: Ctx, p: CbPlayer, kind: ActionCardType | 'pair', cards: CardType[], target: string | null, now: number,
): void {
  const s = c.s;
  s.clock = freeze(s.clock, now);
  s.phase = 'window';
  s.window = { base: { uid: p.uid, kind, cards, target }, nopes: [], endsAt: now + NOPE_WINDOW_MS };
}

// ───────────────────────── الثوابت (للاختبارات والتدقيق) ─────────────────────────

/** فحص الثوابت. يعيد قائمة انتهاكات (فارغة = سليم). */
export function checkInvariants(s: CbState): string[] {
  const bad: string[] = [];
  const alive = aliveCount(s);
  const deckBombs = s.deck.filter((x) => x === 'bomb').length;
  const heldBombs = s.pendingBomb ? 1 : 0;
  if (s.phase !== 'ended') {
    if (deckBombs + heldBombs !== alive - 1) bad.push(`قنابل ${deckBombs}+${heldBombs} != أحياء ${alive} − 1`);
    if (alive >= 2 && s.phase !== 'reinsert' && s.deck.length < 1) bad.push('رزمة فارغة');
  }
  if (deckBombs + heldBombs + s.explodedBombs + s.removedBombs !== s.n - 1) {
    bad.push(`حفظ القنابل: ${deckBombs}+${heldBombs}+${s.explodedBombs}+${s.removedBombs} != ${s.n - 1}`);
  }
  // حفظ البطاقات (غير القنابل): نفس الأعداد الأصلية
  const all: CardType[] = [...s.deck, ...s.discard, ...s.players.flatMap((p) => p.hand)];
  const counts: Record<string, number> = {};
  for (const x of all) counts[x] = (counts[x] ?? 0) + 1;
  const want: Record<string, number> = {
    attack: 4, skip: 4, shuffle: 4, peek: 5, nope: 5, defuse: s.n + 2,
    cat_dalla: 4, cat_ghutra: 4, cat_pearl: 4, cat_ship: 4,
  };
  for (const [k, v] of Object.entries(want)) if ((counts[k] ?? 0) !== v) bad.push(`حفظ البطاقات ${k}: ${counts[k] ?? 0} != ${v}`);
  // لا بطاقات لخارجين
  for (const p of s.players) if (p.status !== 'alive' && p.hand.length) bad.push(`يد لخارج ${p.uid}`);
  for (const p of s.players) {
    if (p.peek) {
      if (p.status !== 'alive') bad.push(`لمحة لخارج ${p.uid}`);
      else if (s.phase === 'ended') bad.push('لمحة بعد النهاية');
      else if (JSON.stringify(p.peek) !== JSON.stringify(s.deck.slice(0, p.peek.length))) bad.push(`لمحة ${p.uid} لا تطابق أعلى الرزمة`);
    }
  }
  if (s.phase !== 'ended') {
    const al = s.players.filter((p) => p.status === 'alive');
    const all = al.every((p) => p.offlineSince !== null);
    if (all !== (s.allOfflineSince !== null)) bad.push('حالة انقطاع الجميع غير متسقة');
  }
  if (s.phase === 'window' && !s.window) bad.push('window مفقودة');
  if (s.phase === 'reinsert' && (!s.reinsert || !s.pendingBomb)) bad.push('reinsert مفقودة');
  if (s.phase === 'turn' && s.players[s.turn.seat].status !== 'alive') bad.push('الدور للاعب غير حي');
  if (s.phase === 'turn' && s.turn.owed < 1) bad.push('أدوار مستحقة < 1');
  if (s.phase === 'turn' && clockDeadline(s.clock) === null) bad.push('مؤقت الدور مجمّد');
  return bad;
}
