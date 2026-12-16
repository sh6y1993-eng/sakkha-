import type { Card, GameState, Pending, PlayerStats, Result, Slot } from './types.ts';

/** ما يراه اللاعبان: بلا ترتيب الرزمة وبلا محتوى الأيدي. */
export interface PublicMatch {
  players: [string, string];
  names: Record<string, string>;
  code: string;
  boards: Record<string, Slot[]>;
  handCounts: Record<string, number>;
  deckCount: number;
  discard: Card[];
  turn: string;
  pending: Omit<Pending, 'card'> | null;
  stats: Record<string, PlayerStats>;
  status: 'playing' | 'finished';
  result: Result | null;
  lastDraw: GameState['lastDraw'];
  version: number;
  /** وقت انتهاء الدور الحالي (توقيت الخادم بالمللي ثانية)، أو null إذا انتهت المباراة */
  deadline: number | null;
  /** نهاية المباراة كلها (توقيت الخادم)، أو null إذا انتهت */
  endsAt: number | null;
}

export function publicView(s: GameState, names: Record<string, string>, code: string, deadline: number | null = null, endsAt: number | null = null): PublicMatch {
  const [a, b] = s.players;
  return {
    players: s.players,
    names,
    code,
    boards: s.boards,
    handCounts: { [a]: s.hands[a].length, [b]: s.hands[b].length },
    deckCount: s.deck.length,
    discard: s.discard,
    turn: s.turn,
    pending: s.pending
      ? { type: s.pending.type, defender: s.pending.defender, attacker: s.pending.attacker, number: s.pending.number }
      : null,
    stats: s.stats,
    status: s.status,
    result: s.result,
    lastDraw: s.lastDraw,
    version: s.version,
    deadline: s.status === 'playing' ? deadline : null,
    endsAt: s.status === 'playing' ? endsAt : null,
  };
}
