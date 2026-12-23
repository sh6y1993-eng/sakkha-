import type { CAT_TYPES } from './constants.ts';

export type CatType = (typeof CAT_TYPES)[number];
export type ActionCardType = 'attack' | 'skip' | 'shuffle' | 'peek';
export type CardType = ActionCardType | 'nope' | 'defuse' | 'bomb' | CatType;

export type PlayerStatus = 'alive' | 'bomb' | 'withdrawn';
export type WithdrawKind = 'manual' | 'auto';

export interface CbPlayer {
  uid: string;
  seat: number;
  status: PlayerStatus;
  /** سري: يد اللاعب. يُنقل بصف خاص لكل لاعب (P2) ولا يظهر في الصورة العلنية. */
  hand: CardType[];
  /** مهلات متتالية (تُصفَّر بأي فعل يدوي). */
  timeouts: number;
  /** وقت بدء الانقطاع (ms) أو null إن كان متصلاً. */
  offlineSince: number | null;
  /** ترتيب الخروج (1 = أول خارج) أو null. */
  exitIndex: number | null;
  /**
   * سري (صف اللاعب الخاص فقط): نتيجة «لمحة» المخزّنة مؤقتاً، وهي دائماً بداية الرزمة الفعلية.
   * تُبطَل عند الخلط وإعادة القنبلة وحذف قنبلة وخروج اللاعب ونهاية المباراة، وتُقصّ عند كل سحبة.
   */
  peek: CardType[] | null;
}

export interface Clock {
  /** ما تبقّى وقت التجميد أو وقت البدء. */
  remainingMs: number;
  /** وقت بدء الجريان، أو null أثناء التجميد. */
  runningSince: number | null;
  /** هل استُهلك الحد الأدنى (5 ثوانٍ) في هذا الدور. */
  floorUsed: boolean;
}

export interface WindowState {
  /** البطاقة الأصلية الملعوبة. */
  base: { uid: string; kind: ActionCardType | 'pair'; cards: CardType[]; target: string | null };
  /** من لعبوا «اهدا على نفسك» بالترتيب. */
  nopes: string[];
  endsAt: number;
}

export interface ReinsertState {
  uid: string;
  endsAt: number;
}

export interface WithdrawalLog {
  uid: string;
  kind: WithdrawKind;
  turnNo: number;
  afterBombElimination: boolean;
  at: number;
}

export interface PlayerOutcome {
  result: 'win' | 'loss' | 'void';
  xp: number;
  withdrew: boolean;
}

export interface MatchResult {
  status: 'won' | 'void';
  winner: string | null;
  /** نتيجة كل لاعب (لاغية: لا فوز ولا خسارة ولا XP للجميع). */
  outcomes: Record<string, PlayerOutcome>;
  /** سبب الإلغاء (للتشخيص). */
  voidReason?: 'all_offline' | 'engine_error';
  /** هل يستحق الفائز XP (قرار V1.3: لا XP إن انسحب الجميع دون إقصاء بقنبلة). */
  xpEligible: boolean;
}

export interface CbState {
  v: 1;
  n: number;
  /** حسب ترتيب الجلوس. */
  players: CbPlayer[];
  /** سري: الرأس عند الفهرس 0. */
  deck: CardType[];
  /** علني. */
  discard: CardType[];
  phase: 'turn' | 'window' | 'reinsert' | 'ended';
  /** مقعد صاحب الدور والأدوار المستحقّة (يشمل الحالي). */
  turn: { seat: number; owed: number };
  clock: Clock;
  window: WindowState | null;
  reinsert: ReinsertState | null;
  /** قنبلة سُحبت ولم تُدرج بعد (تُحسب ضمن مبدأ القنابل). */
  pendingBomb: boolean;
  /** بداية الفترة التي كان فيها كل الأحياء منقطعين معاً (تُعلَّق الإجراءات التلقائية) أو null. */
  allOfflineSince: number | null;
  /** عدد القنابل التي انفجرت (خارج اللعب). */
  explodedBombs: number;
  /** قنابل حُذفت سراً عند الانسحاب. */
  removedBombs: number;
  bombEliminations: number;
  exits: string[];
  withdrawals: WithdrawalLog[];
  /** رقم خطوة الدور (يزداد عند انتهاء كل خطوة). */
  turnNo: number;
  result: MatchResult | null;
  /** آخر ظهور لكل لاعب (بتوقيت الخادم، من النبضات والحركات). يكتشف به الخادم الانقطاع الصامت. سري ولا يدخل الصورة العلنية. */
  seen?: Record<string, number>;
}

export type CbAction =
  | { type: 'play'; uid: string; card: ActionCardType }
  | { type: 'pair'; uid: string; cat: CatType; target: string }
  | { type: 'nope'; uid: string; chainLen: number }
  | { type: 'draw'; uid: string }
  | { type: 'reinsert'; uid: string; position: number }
  | { type: 'withdraw'; uid: string };

/** حدث علني: لا يحمل أي سر (ترتيب رزمة، موضع قنبلة، نتيجة لمحة، نوع بطاقة مسروقة). */
export type CbEvent =
  | { t: 'start'; seats: string[]; firstUid: string }
  | { t: 'play'; uid: string; card: ActionCardType }
  | { t: 'pair'; uid: string; cat: CatType; target: string }
  | { t: 'nope'; uid: string }
  | { t: 'window_closed'; cancelled: boolean }
  | { t: 'attack'; uid: string; target: string; turns: number }
  | { t: 'skip'; uid: string }
  | { t: 'shuffle'; uid: string }
  | { t: 'peek'; uid: string }
  | { t: 'steal'; uid: string; from: string }
  | { t: 'steal_failed'; uid: string; from: string }
  | { t: 'draw'; uid: string; forced?: boolean }
  | { t: 'bomb'; uid: string }
  | { t: 'defuse'; uid: string }
  | { t: 'reinserted'; uid: string; forced?: boolean }
  | { t: 'exploded'; uid: string }
  | { t: 'withdrew'; uid: string; kind: WithdrawKind }
  | { t: 'timeout'; uid: string }
  | { t: 'turn'; uid: string; owed: number }
  | { t: 'end'; status: 'won' | 'void'; winner: string | null };

/** رسالة خاصة بلاعب واحد (لا تدخل أي مستند علني). */
export type CbPrivate =
  | { to: string; kind: 'stolen'; card: CardType; from: string }
  | { to: string; kind: 'lost'; card: CardType; by: string };

export interface ActionResult {
  state: CbState;
  events: CbEvent[];
  private: CbPrivate[];
}

export interface Rng {
  /** عدد صحيح عشوائي في [0, n). */
  int(n: number): number;
}

export class CbError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
