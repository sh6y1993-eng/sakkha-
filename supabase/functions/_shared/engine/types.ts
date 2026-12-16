export type SpecialKind = 'joker' | 'burn' | 'shield' | 'killer';

export type Card =
  | { id: string; kind: 'number'; value: number }
  | { id: string; kind: SpecialKind };

export type SpecialCard = Extract<Card, { kind: SpecialKind }>;

/** الخانة المغطاة: بطاقة رقمية أو جوكر. */
export type Slot = Extract<Card, { kind: 'number' }> | { id: string; kind: 'joker' } | null;

export interface PlayerStats {
  duplicates: number;
  jokersUsed: number;
  burnsUsed: number;
  shieldsUsed: number;
  killersUsed: number;
  losses: number; // دينار كويتي داخل اللعبة فقط
}

/** قرار حماية معلّق: المباراة متوقفة حتى يقرر المدافع. */
export interface Pending {
  type: 'duplicate' | 'burn';
  defender: string;
  attacker: string | null;
  number: number;
  card: Card; // البطاقة المهاجمة (الرقم المكرر أو الحرق)
}

export interface Result {
  winner: string | null;
  reason: 'full-board' | 'deck-empty' | 'abandoned' | 'time-up';
  covered: Record<string, number>;
}

export interface GameState {
  players: [string, string];
  boards: Record<string, Slot[]>;
  hands: Record<string, SpecialCard[]>;
  deck: Card[]; // سرّي: قمة الرزمة آخر عنصر
  discard: Card[];
  turn: string;
  pending: Pending | null;
  stats: Record<string, PlayerStats>;
  status: 'playing' | 'finished';
  result: Result | null;
  /** آخر سحب. البطاقة الخاصة تبقى null حتى لا تنكشف للخصم. */
  lastDraw: { by: string; card: Extract<Card, { kind: 'number' }> | null; seq: number } | null;
  version: number;
}

export type Action =
  | { type: 'draw' }
  | { type: 'joker'; slot: number }
  | { type: 'burn'; slot: number }
  | { type: 'killer'; slot: number }
  | { type: 'shield'; use: boolean };

/** أحداث علنية فقط: لا يجوز أن تحمل نوع بطاقة خاصة مسحوبة أو ترتيب الرزمة. */
export type GameEvent =
  | { type: 'start'; first: string }
  | { type: 'draw-number'; by: string; value: number }
  | { type: 'draw-special'; by: string }
  | { type: 'cover'; by: string; slot: number }
  | { type: 'joker'; by: string; slot: number }
  | { type: 'burn-attempt'; by: string; target: string; slot: number }
  | { type: 'burned'; by: string; target: string; slot: number }
  | { type: 'killer'; by: string; target: string; slot: number }
  | { type: 'shield'; by: string; against: 'duplicate' | 'burn'; slot: number }
  | { type: 'shield-declined'; by: string; against: 'duplicate' | 'burn'; slot: number }
  | { type: 'penalty'; by: string; slot: number; amount: number }
  | { type: 'timeout'; by: string }
  | { type: 'chat'; by: string; phrase: number }
  | { type: 'end'; winner: string | null; reason: Result['reason'] };
