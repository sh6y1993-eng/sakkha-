/** ألقاب الصكّاك. تُفتح بعدد أيام إنجاز التحدي اليومي (العب 3 مباريات في اليوم). */
export const CHALLENGE_TARGET = 3;

export const TITLES = [
  { name: 'لاعب جديد', need: 0 },
  { name: 'صكّاك مبتدئ', need: 1 },
  { name: 'صكّاك ماهر', need: 3 },
  { name: 'ملك الصكّة', need: 7 },
  { name: 'أسطورة الديار', need: 14 },
];

/** تاريخ اليوم بتوقيت الكويت (UTC+3) — نفس قاعدة الخادم. */
export function kuwaitDay(ms: number = Date.now()) {
  return new Date(ms + 3 * 3600_000).toISOString().slice(0, 10);
}

export interface Stats { games?: number; wins?: number; daily?: Record<string, number>; challengeDays?: number }
