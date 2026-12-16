/** مدة الدور بالمللي ثانية: عند انتهائها ينتقل الدور للخصم بدون سحب (قرار اللاعب: 15 ثانية). */
export const TURN_MS = 15_000;

/** مدة المباراة كاملة: 5 دقائق، وبعدها تُعلن النتيجة بعدد الخانات المغطاة (قرار اللاعب). */
export const MATCH_MS = 5 * 60_000;

/** رسائل المحادثة الجاهزة: لا نص حر، فالخادم يقبل رقم الرسالة فقط. */
export const CHAT_PHRASES = [
  'يا هلا والله',
  'حظ سعيد',
  'لعبة حلوة',
  'عجّل علينا شوي',
  'ما عليك، تعوّض',
  'صكّيتك!',
  'يا سلام!',
  'تسلم إيدك',
] as const;

/** أقل فاصل بين رسالتين من اللاعب نفسه. */
export const CHAT_GAP_MS = 2_000;

/* ===== الذكاء الاصطناعي ومستوى الخبرة (XP) ===== */

/** المستوى n يحتاج 100×n نقطة للوصول إلى n+1، فمجموع نقاط الوصول إلى المستوى L هو 50×L×(L−1). */
export const xpToReach = (level: number) => 50 * level * (level - 1);
export function levelOf(xp: number) {
  let level = 1;
  while (xpToReach(level + 1) <= xp) level += 1;
  return level;
}
/** تقدّم اللاعب داخل مستواه الحالي */
export function levelProgress(xp: number) {
  const level = levelOf(xp);
  return { level, into: xp - xpToReach(level), need: 100 * level };
}

/** درجة صعوبة الخصم الآلي تتبع مستوى اللاعب: 1–2 سهل، 3–5 متوسط، 6 فما فوق صعب. */
export type AiTier = 0 | 1 | 2;
export const aiTierOf = (level: number): AiTier => (level >= 6 ? 2 : level >= 3 ? 1 : 0);
export const AI_TIER_NAMES = ['سهل', 'متوسط', 'صعب'] as const;

/** XP لكل نتيجة: فوز 100، تعادل 40، خسارة 20، وتتضاعف 1× / 1.25× / 1.5× حسب الصعوبة. */
export function xpAward(outcome: 'win' | 'draw' | 'loss', tier: AiTier) {
  const base = outcome === 'win' ? 100 : outcome === 'draw' ? 40 : 20;
  return Math.round(base * [1, 1.25, 1.5][tier]);
}

/** مدة تفكير الخصم الآلي قبل حركته (للإحساس الطبيعي، ويفرضها الخادم). */
export const AI_THINK_MIN_MS = 1_200;
export const AI_THINK_SPREAD_MS = 1_000;
