/**
 * ثوابت «قنبلة القط» — المصدر الوحيد للأعداد والمدد (وثيقة القواعد V1.3).
 * أي تغيير في أعداد البطاقات يستلزم إعادة المحاكاة (قرار V1.3 رقم 7).
 */
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

/** الرزمة الأساسية: 42 بطاقة (22 فعل + 20 قطة). */
export const BASE_COUNTS = {
  attack: 4, // عدّيها ودبّلها
  skip: 4, // فوّتها
  shuffle: 4, // خلّطها
  peek: 5, // لمحة
  nope: 5, // اهدا على نفسك
} as const;

/** أربعة تصاميم لقطط الديوانية فقط (V1.4: حُذف «البشت» نهائياً). */
export const CAT_TYPES = ['cat_dalla', 'cat_ghutra', 'cat_pearl', 'cat_ship'] as const;
export const CATS_EACH = 4;

export const HAND_SIZE = 5; // + كرت تفكيك واحد = 6
export const EXTRA_DEFUSES_IN_DECK = 2;

/** المؤقتات بالمللي ثانية. */
export const TURN_MS = 25_000;
export const NOPE_WINDOW_MS = 4_000;
export const REINSERT_MS = 10_000;
export const RECONNECT_GRACE_MS = 10_000;
export const VOID_ALL_OFFLINE_MS = 60_000;
/** الحضور (قرار P2-ج): العميل يرسل نبضة كل 6 ث؛ من فاتته نبضتان (12 ث) يُعدّ منقطعاً فتبدأ مهلة العودة 10 ث. */
export const HEARTBEAT_MS = 6_000;
export const SILENT_AFTER_MS = 2 * HEARTBEAT_MS;
export const TURN_FLOOR_MS = 5_000; // الحد الأدنى بعد نافذة الرد، مرة واحدة في الدور

export const MAX_TURNS_OWED = 5;
export const CONSECUTIVE_TIMEOUTS_TO_WITHDRAW = 2;

/** XP (V1.4): الفائز 20، من أكمل المباراة دون انسحاب 5، والمنسحب 0. المستوى مشترك مع صكّها. */
export const XP_WIN = 20;
export const XP_COMPLETED = 5;

/** الأسماء العربية المعتمدة للبطاقات (مصدر وحيد للواجهة والقواعد). */
export const CARD_NAMES_AR = {
  attack: 'عدّيها ودبّلها',
  skip: 'فوّتها',
  shuffle: 'خلّطها',
  peek: 'لمحة',
  nope: 'اهدا على نفسك',
  defuse: 'تفكيك',
  bomb: 'قنبلة',
  cat_dalla: 'الدلّة',
  cat_ghutra: 'الغترة',
  cat_pearl: 'اللؤلؤة',
  cat_ship: 'السفينة',
} as const;

/** الغرف (P2-أ). */
export const COUNTDOWN_MS = 3_000; // عدّ البدء بعد جاهزية الجميع (قرار 3)
export const ROOM_MAX_PLAYERS = MAX_PLAYERS;
export const ROOM_MIN_TO_START = MIN_PLAYERS;
/** تنظيف الغرف المهجورة كسولاً عند أول تواصل لاحق (قرار 12). المدد اختيار تنفيذي قابل للتعديل لا قاعدة لعب. */
export const ROOM_IDLE_WAITING_MS = 30 * 60_000; // انتظار أو مرحلة إعادة
export const ROOM_IDLE_PLAYING_MS = 3 * 3_600_000; // شبكة أمان فقط؛ إلغاء المباراة المنقطعة تتولاه خدمة اللعب (60 ث)
export const ROOM_RETENTION_MS = 7 * 24 * 3_600_000; // الاحتفاظ بالغرف المغلقة والمباريات المنتهية 7 أيام من نهايتها/إغلاقها الفعلي
export const ROOM_SWEEP_EVERY_MS = 60_000; // أقصى تكرار للتنظيف الكسول داخل نسخة خدمة واحدة
export const ROOM_CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // بلا I وL وO لتفادي الالتباس

/**
 * اللعب ضد البوت (قرارات المستخدم، 26 ديسمبر): الصعوبة من مجموع خبرة اللاعب في فجّرها:
 * سهل أقل من 100، متوسط من 100 إلى 499، صعب من 500. خبرة المباراة ضد البوت مخفّضة بنصف،
 * وبسقف يومي (آخر 24 ساعة). الرقم 50 اقتراحي من التنفيذ لأن القرار لم يحدّده، ويُعدَّل هنا وحده.
 */
export const BOT_MEDIUM_FROM_XP = 100;
export const BOT_HARD_FROM_XP = 500;
export const BOT_XP_WIN = 10;
export const BOT_XP_COMPLETED = 2;
export const BOT_XP_DAILY_CAP = 50;
export const BOT_XP_WINDOW_MS = 24 * 3_600_000;
/** زمن «تفكير» البوت: يلعب بعد بداية دوره/النافذة بهذه المدة (من 1.0 إلى نحو 2.6 ث). */
export const BOT_THINK_MIN_MS = 1_000;
export const BOT_THINK_SPAN_MS = 1_600;

export type BotLevel = 'easy' | 'medium' | 'hard';
export const LEVEL_AR: Record<BotLevel, string> = { easy: 'سهل', medium: 'متوسط', hard: 'صعب' };

/**
 * العملات والمتجر (قرارات المستخدم، 31 ديسمبر): رصيد ابتدائي 200، الفوز 100 (فقط، بلا إضافة للإكمال)،
 * إكمال المباراة 25، المنسحب 0، مكافأة يومية 100، بلا سقف يومي، وتُمنح في المباريات ضد البوت بنفس الأرقام.
 * شروط الأهلية مثل الخبرة بالضبط (الملغاة بلا عملات، والفائز الذي انسحب خصومه دون إقصاء بقنبلة بلا عملات).
 * المتجر مظاهر شكلية فقط: لا أثر لأي منها على قواعد اللعب.
 */
export const COINS_START = 200;
export const COINS_WIN = 100;
export const COINS_COMPLETED = 25;
export const COINS_DAILY = 100;
export const KUWAIT_UTC_OFFSET_MS = 3 * 3_600_000; // اليوم الجديد للمكافأة يبدأ عند منتصف الليل بتوقيت الكويت

export type ShopSlot = 'back' | 'pic' | 'frame' | 'title';
export const SHOP_SLOTS: readonly ShopSlot[] = ['back', 'pic', 'frame', 'title'];
export const SHOP_ITEMS = [
  { id: 'back_brass', slot: 'back', price: 1500 },
  { id: 'back_night', slot: 'back', price: 1500 },
  { id: 'back_sand', slot: 'back', price: 1500 },
  { id: 'back_neon', slot: 'back', price: 1500 },
  { id: 'pic_bomb', slot: 'pic', price: 1000 },
  { id: 'pic_crown', slot: 'pic', price: 1000 },
  { id: 'pic_fire', slot: 'pic', price: 1000 },
  { id: 'frame_gold', slot: 'frame', price: 1000 },
  { id: 'frame_flame', slot: 'frame', price: 1000 },
  { id: 'frame_ice', slot: 'frame', price: 1000 },
  { id: 'title_king', slot: 'title', price: 500 },
  { id: 'title_hunter', slot: 'title', price: 500 },
  { id: 'title_dalla', slot: 'title', price: 500 },
  { id: 'title_brave', slot: 'title', price: 500 },
] as const satisfies readonly { id: string; slot: ShopSlot; price: number }[];
export type ShopItemId = (typeof SHOP_ITEMS)[number]['id'];
