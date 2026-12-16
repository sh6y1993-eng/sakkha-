import type { Action, Card, GameEvent, GameState, PlayerStats, Result, Slot, SpecialCard, SpecialKind } from './types.ts';

export class GameError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'GameError';
  }
}

const emptyStats = (): PlayerStats => ({
  duplicates: 0, jokersUsed: 0, burnsUsed: 0, shieldsUsed: 0, killersUsed: 0, losses: 0,
});

export const coveredCount = (board: Slot[]) => board.filter(Boolean).length;

export const opponentOf = (s: GameState, uid: string) =>
  s.players[0] === uid ? s.players[1] : s.players[0];

export function createGame(
  players: [string, string],
  shuffledDeck: Card[],
  first: string,
): { state: GameState; events: GameEvent[] } {
  if (players[0] === players[1]) throw new GameError('same-player', 'اللاعبان يجب أن يكونا مختلفين');
  if (!players.includes(first)) throw new GameError('bad-first', 'اللاعب البادئ غير موجود');
  const [a, b] = players;
  const state: GameState = {
    players,
    boards: { [a]: Array<Slot>(9).fill(null), [b]: Array<Slot>(9).fill(null) },
    hands: { [a]: [], [b]: [] },
    deck: shuffledDeck.slice(),
    discard: [],
    turn: first,
    pending: null,
    stats: { [a]: emptyStats(), [b]: emptyStats() },
    status: 'playing',
    result: null,
    lastDraw: null,
    version: 1,
  };
  return { state, events: [{ type: 'start', first }] };
}

/** يطبّق حركة واحدة ويعيد حالة جديدة. لا يعدّل الحالة المُدخلة. */
export function applyAction(
  input: GameState,
  uid: string,
  action: Action,
): { state: GameState; events: GameEvent[] } {
  const s: GameState = structuredClone(input);
  const events: GameEvent[] = [];

  if (!s.players.includes(uid)) throw new GameError('not-player', 'لست لاعباً في هذه المباراة');
  if (s.status !== 'playing') throw new GameError('finished', 'انتهت المباراة');

  if (action.type === 'shield') {
    resolveShield(s, uid, action.use, events);
  } else {
    if (s.pending) throw new GameError('pending', 'بانتظار قرار الحماية');
    if (s.turn !== uid) throw new GameError('not-your-turn', 'ليس دورك');
    switch (action.type) {
      case 'draw': draw(s, uid, events); break;
      case 'joker': playJoker(s, uid, action.slot, events); break;
      case 'burn': playBurn(s, uid, action.slot, events); break;
      case 'killer': playKiller(s, uid, action.slot, events); break;
      default: throw new GameError('bad-action', 'حركة غير معروفة');
    }
  }

  if (!s.pending) finishTurn(s, events);
  s.version += 1;
  return { state: s, events };
}

function assertSlot(slot: number) {
  if (!Number.isInteger(slot) || slot < 0 || slot > 8) throw new GameError('bad-slot', 'خانة غير صحيحة');
}

function takeFromHand(s: GameState, uid: string, kind: SpecialKind): SpecialCard {
  const i = s.hands[uid].findIndex((c) => c.kind === kind);
  if (i < 0) throw new GameError('no-card', 'لا تملك هذه البطاقة');
  return s.hands[uid].splice(i, 1)[0];
}

function draw(s: GameState, uid: string, events: GameEvent[]) {
  const card = s.deck.pop();
  if (!card) throw new GameError('deck-empty', 'انتهت الرزمة');
  const seq = s.version + 1;

  if (card.kind !== 'number') {
    s.hands[uid].push(card);
    s.lastDraw = { by: uid, card: null, seq };
    events.push({ type: 'draw-special', by: uid });
    return;
  }

  s.lastDraw = { by: uid, card, seq };
  events.push({ type: 'draw-number', by: uid, value: card.value });
  const slot = card.value - 1;
  if (!s.boards[uid][slot]) {
    s.boards[uid][slot] = card;
    events.push({ type: 'cover', by: uid, slot });
    return;
  }

  // رقم مكرر (سواء كانت الخانة برقم أو بجوكر)
  s.stats[uid].duplicates += 1;
  if (s.hands[uid].some((c) => c.kind === 'shield')) {
    s.pending = { type: 'duplicate', defender: uid, attacker: null, number: card.value, card };
  } else {
    penalize(s, uid, slot, card, events);
  }
}

function penalize(s: GameState, uid: string, slot: number, drawn: Card, events: GameEvent[]) {
  const amount = slot + 1;
  s.stats[uid].losses += amount;
  const covering = s.boards[uid][slot];
  if (covering) s.discard.push(covering);
  s.boards[uid][slot] = null;
  s.discard.push(drawn);
  events.push({ type: 'penalty', by: uid, slot, amount });
}

function playJoker(s: GameState, uid: string, slot: number, events: GameEvent[]) {
  assertSlot(slot);
  if (s.boards[uid][slot]) throw new GameError('slot-covered', 'الخانة مغطاة');
  const card = takeFromHand(s, uid, 'joker');
  s.boards[uid][slot] = card as Slot;
  s.stats[uid].jokersUsed += 1;
  events.push({ type: 'joker', by: uid, slot });
}

function playBurn(s: GameState, uid: string, slot: number, events: GameEvent[]) {
  assertSlot(slot);
  const target = opponentOf(s, uid);
  const covering = s.boards[target][slot];
  if (!covering) throw new GameError('slot-empty', 'الخانة فارغة');
  if (covering.kind !== 'number') throw new GameError('joker-immune', 'الحرق لا يصيب الجوكر');
  const card = takeFromHand(s, uid, 'burn');
  s.stats[uid].burnsUsed += 1;
  events.push({ type: 'burn-attempt', by: uid, target, slot });
  if (s.hands[target].some((c) => c.kind === 'shield')) {
    s.pending = { type: 'burn', defender: target, attacker: uid, number: slot + 1, card };
  } else {
    burn(s, uid, target, slot, card, events);
  }
}

function burn(s: GameState, by: string, target: string, slot: number, card: Card, events: GameEvent[]) {
  const covering = s.boards[target][slot];
  if (covering) s.discard.push(covering);
  s.boards[target][slot] = null;
  s.discard.push(card);
  events.push({ type: 'burned', by, target, slot });
}

function playKiller(s: GameState, uid: string, slot: number, events: GameEvent[]) {
  assertSlot(slot);
  const target = opponentOf(s, uid);
  const covering = s.boards[target][slot];
  if (covering?.kind !== 'joker') throw new GameError('no-joker', 'لا يوجد جوكر في هذه الخانة');
  const card = takeFromHand(s, uid, 'killer');
  s.stats[uid].killersUsed += 1;
  s.discard.push(covering, card);
  s.boards[target][slot] = null;
  events.push({ type: 'killer', by: uid, target, slot });
}

function resolveShield(s: GameState, uid: string, use: boolean, events: GameEvent[]) {
  const p = s.pending;
  if (!p) throw new GameError('no-pending', 'لا يوجد ما يستدعي الحماية');
  if (p.defender !== uid) throw new GameError('not-defender', 'القرار ليس لك');
  if (typeof use !== 'boolean') throw new GameError('bad-action', 'قرار غير صحيح');
  const slot = p.number - 1;
  s.pending = null;
  if (use) {
    s.discard.push(takeFromHand(s, uid, 'shield'), p.card);
    s.stats[uid].shieldsUsed += 1;
    events.push({ type: 'shield', by: uid, against: p.type, slot });
    return;
  }
  events.push({ type: 'shield-declined', by: uid, against: p.type, slot });
  if (p.type === 'duplicate') penalize(s, uid, slot, p.card, events);
  else burn(s, p.attacker!, uid, slot, p.card, events);
}

function end(s: GameState, winner: string | null, reason: Result['reason'], events: GameEvent[]) {
  const [a, b] = s.players;
  s.status = 'finished';
  s.result = {
    winner, reason,
    covered: { [a]: coveredCount(s.boards[a]), [b]: coveredCount(s.boards[b]) },
  };
  events.push({ type: 'end', winner, reason });
}

/** يُستدعى بعد اكتمال أثر الحركة: فوز مباشر، ثم نفاد الرزمة، ثم نقل الدور. */
function finishTurn(s: GameState, events: GameEvent[]) {
  const full = s.players.find((p) => coveredCount(s.boards[p]) === 9);
  if (full) return end(s, full, 'full-board', events);
  if (s.deck.length === 0) {
    const [a, b] = s.players;
    const ca = coveredCount(s.boards[a]);
    const cb = coveredCount(s.boards[b]);
    return end(s, ca === cb ? null : ca > cb ? a : b, 'deck-empty', events);
  }
  s.turn = opponentOf(s, s.turn);
}

/** إنهاء المباراة بلا فائز عند مغادرة أحد اللاعبين. */
/** انتهى وقت الدور: قرار حماية معلّق = بدون حماية، وإلا يمرّ الدور للخصم بلا سحب. */
export function timeoutTurn(input: GameState): { state: GameState; events: GameEvent[] } {
  if (input.status !== 'playing') throw new GameError('finished', 'انتهت المباراة');
  if (input.pending) {
    const defender = input.pending.defender;
    const r = applyAction(input, defender, { type: 'shield', use: false });
    return { state: r.state, events: [{ type: 'timeout', by: defender }, ...r.events] };
  }
  const s = structuredClone(input);
  const events: GameEvent[] = [{ type: 'timeout', by: s.turn }];
  s.turn = opponentOf(s, s.turn);
  s.version += 1;
  return { state: s, events };
}

/** انتهت مدة المباراة (5 دقائق): الفائز هو الأقل خسارة (مجموع الأوراق المكررة المحسوبة ضد اللاعب)، والتساوي تعادل. */
export function endByTime(input: GameState): { state: GameState; events: GameEvent[] } {
  if (input.status !== 'playing') throw new GameError('finished', 'انتهت المباراة');
  const s = structuredClone(input);
  const events: GameEvent[] = [];
  s.pending = null;
  const [a, b] = s.players;
  const la = s.stats[a].losses;
  const lb = s.stats[b].losses;
  end(s, la === lb ? null : la < lb ? a : b, 'time-up', events);
  s.version += 1;
  return { state: s, events };
}

export function abandon(input: GameState): { state: GameState; events: GameEvent[] } {
  const s: GameState = structuredClone(input);
  const events: GameEvent[] = [];
  if (s.status !== 'playing') return { state: s, events };
  s.pending = null;
  end(s, null, 'abandoned', events);
  s.version += 1;
  return { state: s, events };
}
