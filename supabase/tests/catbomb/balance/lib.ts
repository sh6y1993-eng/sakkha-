/**
 * حارس توازن المقاعد في «قنبلة القط» — المنطق الإحصائي (بلا تشغيل مباريات).
 * لا يعدّل شيئاً: يقارن فقط ما يقيسه المحرك بخط الأساس المحفوظ في baseline.json.
 * أي تغيير في خط الأساس يتم يدوياً بعد موافقة المالك (انظر README.md).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASE_COUNTS, CAT_TYPES, CATS_EACH, EXTRA_DEFUSES_IN_DECK, HAND_SIZE } from '../../../functions/_shared/catbomb/constants.ts';
import { deal } from '../../../functions/_shared/catbomb/deck.ts';
import { seeded } from '../helpers.ts';

export interface Baseline {
  version: string;
  source: string;
  fingerprint: {
    baseCounts: Record<string, number>;
    catTypes: number; catsEach: number; handSize: number; extraDefusesInDeck: number;
    baseDeckSize: number;
    deckSizeAtStart: Record<string, number>;
  };
  botFingerprint?: { file: string; sha256_16: string; note: string };
  seatWinRate: Record<string, number[]>;
  meanTurns: Record<string, { mean: number; sd: number }>;
  thresholds: { warnZ: number; failZ: number; failTurnsZ: number; spreadWarnPP: number; spreadFailPP: number; maxVoidRate: number; legacyLimitPP: number };
}

export function loadBaseline(path?: string): Baseline {
  const file = path ?? join(dirname(fileURLToPath(import.meta.url)), 'baseline.json');
  return JSON.parse(readFileSync(file, 'utf8')) as Baseline;
}

// ───────────── 1) بصمة الإعدادات (فورية وحتمية) ─────────────

export interface Fingerprint {
  baseCounts: Record<string, number>;
  catTypes: number; catsEach: number; handSize: number; extraDefusesInDeck: number;
  baseDeckSize: number;
  deckSizeAtStart: Record<string, number>;
}

/** البصمة الحالية مأخوذة من الثوابت ومن التوزيع الفعلي (deal)، فتلتقط تغييراً في أيٍّ منهما. */
export function currentFingerprint(): Fingerprint {
  const baseCounts: Record<string, number> = { ...BASE_COUNTS };
  const deckSizeAtStart: Record<string, number> = {};
  for (let n = 2; n <= 6; n++) deckSizeAtStart[String(n)] = deal(n, seeded(1)).deck.length;
  const baseDeckSize = Object.values(baseCounts).reduce((a, b) => a + b, 0) + CAT_TYPES.length * CATS_EACH;
  return {
    baseCounts, catTypes: CAT_TYPES.length, catsEach: CATS_EACH, handSize: HAND_SIZE,
    extraDefusesInDeck: EXTRA_DEFUSES_IN_DECK, baseDeckSize, deckSizeAtStart,
  };
}

/** قائمة الفروقات بين البصمة الحالية وخط الأساس (فارغة = مطابقة). */
export function diffFingerprint(cur: Fingerprint, base: Baseline['fingerprint']): string[] {
  const out: string[] = [];
  const cmp = (name: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${name}: الحالي ${JSON.stringify(a)} ≠ خط الأساس ${JSON.stringify(b)}`);
  };
  cmp('أعداد البطاقات الأساسية', cur.baseCounts, base.baseCounts);
  cmp('عدد تصاميم القطط', cur.catTypes, base.catTypes);
  cmp('عدد كل تصميم', cur.catsEach, base.catsEach);
  cmp('حجم اليد (بلا المقص)', cur.handSize, base.handSize);
  cmp('مقصات إضافية في الرزمة', cur.extraDefusesInDeck, base.extraDefusesInDeck);
  cmp('حجم الرزمة الأساسية', cur.baseDeckSize, base.baseDeckSize);
  cmp('حجم الرزمة عند البداية لكل عدد لاعبين', cur.deckSizeAtStart, base.deckSizeAtStart);
  return out;
}

// ───────────── 2) التقييم الإحصائي لنتائج المباريات ─────────────

export type Status = 'ok' | 'warn' | 'fail';

export interface SeatRow {
  seat: number; observed: number; baseline: number; diffPP: number; z: number; status: Status;
  /** مقعد يتجاوز ±0.5 نقطة عن 1/N في خط الأساس نفسه (معروف ومقبول من المالك، للمعلومة فقط). */
  knownLegacyExceed: boolean;
}

export interface SizeResult {
  n: number; games: number; voids: number; wins: number[];
  rows: SeatRow[]; spreadPP: number; baselineSpreadPP: number;
  turns: { mean: number; baselineMean: number; z: number; status: Status };
  messages: string[]; status: Status;
}

const worse = (a: Status, b: Status): Status => (a === 'fail' || b === 'fail' ? 'fail' : a === 'warn' || b === 'warn' ? 'warn' : 'ok');

export function evaluateSize(
  base: Baseline, n: number, games: number, voids: number, wins: number[], turnsSum: number,
): SizeResult {
  const th = base.thresholds;
  const ok = games - voids;
  const bRates = base.seatWinRate[String(n)];
  const messages: string[] = [];
  let status: Status = 'ok';
  const rows: SeatRow[] = wins.map((w, seat) => {
    const obs = w / ok;
    const b = bRates[seat];
    const se = Math.sqrt((b * (1 - b)) / ok);
    const z = (obs - b) / se;
    let st: Status = 'ok';
    if (Math.abs(z) > th.failZ) st = 'fail'; else if (Math.abs(z) > th.warnZ) st = 'warn';
    if (st !== 'ok') {
      messages.push(`${st === 'fail' ? 'فشل' : 'تنبيه'}: ${n} لاعبين، المقعد ${seat + 1}: نسبة الفوز ${(obs * 100).toFixed(2)}% مقابل خط الأساس ${(b * 100).toFixed(2)}% (فرق ${((obs - b) * 100).toFixed(2)} نقطة، z=${z.toFixed(1)})`);
    }
    status = worse(status, st);
    return { seat: seat + 1, observed: obs, baseline: b, diffPP: (obs - b) * 100, z, status: st, knownLegacyExceed: Math.abs(b - 1 / n) * 100 > th.legacyLimitPP };
  });
  const rates = rows.map((r) => r.observed);
  const spreadPP = (Math.max(...rates) - Math.min(...rates)) * 100;
  const baselineSpreadPP = (Math.max(...bRates) - Math.min(...bRates)) * 100;
  // حدا الفارق يتسعان تلقائياً مع ضجيج العينة الصغيرة (الفارق بين أكبر وأصغر مقعد يتضخم بالضجيج)
  const sePP = Math.sqrt((1 / n) * (1 - 1 / n) / ok) * 100;
  const spreadWarn = Math.max(th.spreadWarnPP, baselineSpreadPP + 4 * sePP);
  const spreadFail = Math.max(th.spreadFailPP, baselineSpreadPP + 8 * sePP);
  if (spreadPP > spreadFail) {
    messages.push(`فشل: ${n} لاعبين: الفارق بين أقوى وأضعف مقعد ${spreadPP.toFixed(2)} نقطة، يتجاوز سقف الأمان ${spreadFail.toFixed(2)} (خط الأساس ${baselineSpreadPP.toFixed(2)})`);
    status = worse(status, 'fail');
  } else if (spreadPP > spreadWarn) {
    messages.push(`تنبيه: ${n} لاعبين: الفارق بين المقاعد ${spreadPP.toFixed(2)} نقطة، فوق حد التنبيه ${spreadWarn.toFixed(2)} (خط الأساس ${baselineSpreadPP.toFixed(2)})`);
    status = worse(status, 'warn');
  }
  // مباريات لاغية = خلل في القواعد أو المحرك
  if (voids / games > th.maxVoidRate) {
    messages.push(`فشل: ${n} لاعبين: ${voids} مباراة لاغية من ${games} (الحد ${th.maxVoidRate * 100}%)`);
    status = worse(status, 'fail');
  }
  // متوسط أدوار المباراة: كاشف عام لانجراف القواعد
  const bt = base.meanTurns[String(n)];
  const meanTurns = turnsSum / ok;
  const tz = (meanTurns - bt.mean) / (bt.sd / Math.sqrt(ok));
  // دقة خط الأساس نفسه مقرّبة إلى 0.1، فنضيف هامشاً 0.05 على الفرق قبل حساب z
  const tzAdj = Math.sign(tz) * Math.max(0, Math.abs(meanTurns - bt.mean) - 0.05) / (bt.sd / Math.sqrt(ok));
  let ts: Status = 'ok';
  if (Math.abs(tzAdj) > th.failTurnsZ) ts = 'fail'; else if (Math.abs(tzAdj) > th.warnZ) ts = 'warn';
  if (ts !== 'ok') {
    messages.push(`${ts === 'fail' ? 'فشل' : 'تنبيه'}: ${n} لاعبين: متوسط أدوار المباراة ${meanTurns.toFixed(2)} مقابل ${bt.mean} في خط الأساس (z=${tzAdj.toFixed(1)}) — تغيّرت وتيرة اللعبة`);
  }
  status = worse(status, ts);
  return { n, games, voids, wins, rows, spreadPP, baselineSpreadPP, turns: { mean: meanTurns, baselineMean: bt.mean, z: tzAdj, status: ts }, messages, status };
}

export function formatSize(r: SizeResult): string {
  const L: string[] = [];
  L.push(`── ${r.n} لاعبين: ${r.games} مباراة (لاغية ${r.voids}) — ${label(r.status)}`);
  L.push('  المقعد | الفوز المقاس | خط الأساس | الفرق (نقطة) |    z | الحالة');
  for (const x of r.rows) {
    L.push(`  ${String(x.seat).padStart(5)}  | ${(x.observed * 100).toFixed(2).padStart(10)}% | ${(x.baseline * 100).toFixed(2).padStart(8)}% | ${x.diffPP.toFixed(2).padStart(12)} | ${x.z.toFixed(1).padStart(4)} | ${label(x.status)}${x.knownLegacyExceed ? '  (*)' : ''}`);
  }
  L.push(`  الفارق بين المقاعد: ${r.spreadPP.toFixed(2)} نقطة (خط الأساس ${r.baselineSpreadPP.toFixed(2)}) | متوسط الأدوار ${r.turns.mean.toFixed(2)} (خط الأساس ${r.turns.baselineMean})`);
  return L.join('\n');
}

export const label = (s: Status): string => (s === 'ok' ? 'سليم' : s === 'warn' ? 'تنبيه' : 'فشل');

// ───────────── 3) بصمة البوت: تغيّره يُبطل المقارنة ولا يعني اختلال التوازن ─────────────

const BOT_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'bot.ts');

/** أول 16 خانة من SHA-256 لملف البوت (بعد توحيد نهايات الأسطر). */
export function botFingerprint(path: string = BOT_PATH): string {
  const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** رسالة تغيّر البوت، أو null إن طابق خط الأساس. غياب البصمة في خط الأساس يُعدّ تغيّراً. */
export function botChangeMessage(base: Baseline, path: string = BOT_PATH): string | null {
  const want = base.botFingerprint?.sha256_16;
  const got = botFingerprint(path);
  if (want === got) return null;
  return `تغيّرت سياسة البوت (bot.ts): بصمة خط الأساس ${want ?? 'غير موجودة'} ← الحالية ${got}. `
    + 'القياس لم يعد قابلاً للمقارنة بخط الأساس، وتغيّر البوت وحده لا يعني أن توازن اللعبة اختلّ. '
    + 'لن يُصنَّف أي انحراف في نسب الفوز فشلاً في التوازن. لإعادة القياس: احسب خط أساس جديداً بالبوت الجديد واطلب موافقة المالك قبل تحديث baseline.json (لا يُحدَّث تلقائياً).';
}

export type Overall = 'ok' | 'warn' | 'fail' | 'incomparable';

/**
 * القرار النهائي (دالة نقية):
 * - فرق بصمة الإعدادات (البطاقات/التوزيع) = فشل دائماً، فهو لا يتعلق بالبوت.
 * - إن تغيّر البوت: نتائج الفوز معلوماتية فقط → «غير قابل للمقارنة» (رمز خروج 3) لا فشل توازن.
 * - غير ذلك: أسوأ حالة بين الأحجام.
 */
export function decideOverall(
  input: { fingerprintDiffs: string[]; botChanged: boolean; sizeStatuses: Status[]; strict?: boolean },
): { overall: Overall; exitCode: number } {
  if (input.fingerprintDiffs.length) return { overall: 'fail', exitCode: 1 };
  if (input.botChanged) return { overall: 'incomparable', exitCode: 3 };
  if (input.sizeStatuses.includes('fail')) return { overall: 'fail', exitCode: 1 };
  if (input.sizeStatuses.includes('warn')) return { overall: 'warn', exitCode: input.strict ? 2 : 0 };
  return { overall: 'ok', exitCode: 0 };
}
