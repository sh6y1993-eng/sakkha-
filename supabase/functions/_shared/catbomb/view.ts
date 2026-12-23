import { clockDeadline } from './timers.ts';
import type { ActionCardType, CardType, CbState, MatchResult, PlayerStatus } from './types.ts';

/**
 * الصورة العلنية للمباراة (تُكتب في مستند `matches/{id}` العلني). لا تحمل: ترتيب الرزمة،
 * مواضع القنابل، نتائج لمحة، يد أي لاعب، ولا سجل الانسحابات.
 */
export interface PublicView {
  n: number;
  phase: CbState['phase'];
  players: { uid: string; seat: number; status: PlayerStatus; handCount: number; exitIndex: number | null; offline: boolean }[];
  deckCount: number;
  discard: CardType[];
  turn: { uid: string; owed: number } | null;
  /** موعد نفاد مؤقت الدور (مطلق بتوقيت الخادم) أو null أثناء التجميد؛ والمتبقي وقت التجميد. */
  clock: { deadline: number | null; frozenMs: number | null };
  window: {
    kind: ActionCardType | 'pair';
    owner: string;
    cards: CardType[];
    target: string | null;
    nopes: string[];
    endsAt: number;
  } | null;
  reinsert: { uid: string; endsAt: number } | null;
  exits: string[];
  turnNo: number;
  result: MatchResult | null;
}

export function publicView(s: CbState): PublicView {
  return {
    n: s.n,
    phase: s.phase,
    players: s.players.map((p) => ({
      uid: p.uid, seat: p.seat, status: p.status, handCount: p.hand.length, exitIndex: p.exitIndex,
      offline: p.offlineSince !== null,
    })),
    deckCount: s.deck.length,
    discard: [...s.discard],
    turn: s.phase === 'ended' ? null : { uid: s.players[s.turn.seat].uid, owed: s.turn.owed },
    clock: s.phase === 'turn'
      ? { deadline: clockDeadline(s.clock), frozenMs: null }
      : { deadline: null, frozenMs: s.phase === 'window' ? s.clock.remainingMs : null },
    window: s.window
      ? {
        kind: s.window.base.kind,
        owner: s.window.base.uid,
        cards: [...s.window.base.cards],
        target: s.window.base.target,
        nopes: [...s.window.nopes],
        endsAt: s.window.endsAt,
      }
      : null,
    reinsert: s.reinsert ? { ...s.reinsert } : null,
    exits: [...s.exits],
    turnNo: s.turnNo,
    result: s.result ? { ...s.result } : null,
  };
}

/** الصف الخاص بلاعب واحد (يقرؤه صاحبه فقط): يده ونتيجة «لمحة» المخزّنة مؤقتاً. */
export function privateRow(s: CbState, uid: string): { hand: CardType[]; peek: CardType[] | null } {
  const p = s.players.find((x) => x.uid === uid);
  return { hand: [...(p?.hand ?? [])], peek: p?.peek ? [...p.peek] : null };
}
