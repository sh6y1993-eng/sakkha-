/**
 * حارس توازن المقاعد — «قنبلة القط». أمر مستقل للقراءة فقط: لا يعدّل قواعد ولا بطاقات ولا ملفات.
 *
 *   npm run guard:seats                 # سريع: 20,000 مباراة لكل حجم (نحو دقيقتين)
 *   npm run guard:seats:full            # كامل: 200,000 مباراة لكل حجم (نحو 15 دقيقة)
 *   ... --baseline <ملف.json>           # خط أساس بديل للقراءة فقط (للاختبارات)
 *   npx tsx supabase/tests/catbomb/balance/guard.ts --games 50000 --sizes 2,3 --offset 7 --strict
 *
 * رمز الخروج: 0 = سليم (قد توجد تنبيهات)، 1 = فشل (انحراف أو تغيّر إعدادات)، 2 = تنبيهات مع --strict،
 * 3 = غير قابل للمقارنة (تغيّر البوت؛ لا يعني اختلال التوازن).
 */
import { botChangeMessage, currentFingerprint, decideOverall, diffFingerprint, formatSize, label, loadBaseline } from './lib.ts';
import type { SizeResult } from './lib.ts';
import { runSize } from './run.ts';

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const games = Number(process.env.CB_GUARD_GAMES ?? arg('games', '20000'));
const sizes = arg('sizes', '2,3,4,5,6').split(',').map(Number);
const offset = Number(arg('offset', '0'));
const strict = process.argv.includes('--strict');

const base = loadBaseline(process.argv.includes('--baseline') ? arg('baseline', '') : undefined);
const t0 = Date.now();
console.log(`حارس توازن المقاعد — قنبلة القط (خط الأساس ${base.version})`);
console.log(`مباريات لكل حجم: ${games} | الأحجام: ${sizes.join(', ')} | إزاحة البذور: ${offset}`);
console.log(`مصدر خط الأساس: ${base.source}\n`);

const botMsg = botChangeMessage(base);
if (botMsg) {
  console.log('⚠ غير قابل للمقارنة: ' + botMsg + '\n');
}

// 1) بصمة الإعدادات
const fpDiff = diffFingerprint(currentFingerprint(), base.fingerprint);
if (fpDiff.length) {
  console.log('فشل: تغيّرت إعدادات البطاقات/التوزيع عن خط الأساس:');
  for (const d of fpDiff) console.log('  • ' + d);
  console.log('  ← أي تغيير في الأعداد قد يقلب توازن المقاعد (خصوصاً عند لاعبين، حيث تهدم زوجية الرزمة التوازن).');
  console.log('    أعد دراسة المقاعد بالمحاكاة واطلب موافقة المالك قبل تحديث baseline.json.\n');
} else console.log('بصمة الإعدادات: مطابقة لخط الأساس\n');

// 2) نسب الفوز لكل مقعد
const results: SizeResult[] = [];
for (const n of sizes) {
  const r = runSize(n, games, offset, base);
  results.push(r);
  console.log(formatSize(r));
  for (const m of r.messages) console.log((botMsg ? '  (معلوماتي، لا يُعدّ فشل توازن) ' : '  ! ') + m);
  console.log('');
}
const warns = results.flatMap((r) => r.messages).filter((m) => m.startsWith('تنبيه')).length;
console.log(`(*) مقعد ينحرف أصلاً أكثر من ±0.5 نقطة في خط الأساس المعتمد من المالك — معلوماتي فقط.`);
const { overall, exitCode } = decideOverall({ fingerprintDiffs: fpDiff, botChanged: botMsg !== null, sizeStatuses: results.map((r) => r.status), strict });
const overallLabel = overall === 'incomparable' ? 'غير قابل للمقارنة (تغيّر البوت)' : label(overall);
console.log(`النتيجة النهائية: ${overallLabel}${warns && overall !== 'incomparable' ? ` (${warns} تنبيه)` : ''} — الزمن ${((Date.now() - t0) / 1000).toFixed(0)} ثانية`);
if (overall === 'fail') console.log('لم يُعدَّل شيء تلقائياً. راجع الرسائل أعلاه؛ لا يُحدَّث خط الأساس إلا بقرار المالك.');
if (overall === 'incomparable') console.log('لم يُعدَّل شيء تلقائياً، ولم يُنشأ خط أساس جديد. القرار للمالك.');
process.exit(exitCode);
