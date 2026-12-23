/**
 * اختبارات حارس توازن المقاعد (سريعة، تدخل ضمن npm run test:cb).
 * الحارس الكامل المبني على آلاف المباريات: npm run guard:seats  (انظر balance/README.md).
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BASE_COUNTS } from '../../functions/_shared/catbomb/constants.ts';
import { botChangeMessage, botFingerprint, currentFingerprint, decideOverall, diffFingerprint, evaluateSize, loadBaseline } from './balance/lib.ts';
import { runSize } from './balance/run.ts';

const base = loadBaseline();
const counts = base.fingerprint.baseCounts;

/** عدد انتصارات يطابق نسباً معينة تماماً. */
const winsFor = (n: number, games: number, rates: number[]): number[] => rates.map((r) => Math.round(r * games));

describe('بصمة الإعدادات مقابل خط الأساس', () => {
  it('الإعدادات الحالية (الأعداد والتوزيع وحجم الرزمة) تطابق خط الأساس V1.4', () => {
    expect(diffFingerprint(currentFingerprint(), base.fingerprint)).toEqual([]);
  });
  it('أحجام الرزمة المعتمدة 31/27/23/19/15، والرزمة الأساسية 38', () => {
    const fp = currentFingerprint();
    expect(fp.deckSizeAtStart).toEqual({ 2: 31, 3: 27, 4: 23, 5: 19, 6: 15 });
    expect(fp.baseDeckSize).toBe(38);
  });
  it('الكشف: تغيير عدد أي بطاقة أساسية يظهر فرقاً صريحاً (ثم يُعاد الثابت)', () => {
    const mut = BASE_COUNTS as unknown as Record<string, number>;
    const old = mut.peek;
    try {
      mut.peek = old + 1;
      const d = diffFingerprint(currentFingerprint(), base.fingerprint);
      expect(d.length).toBeGreaterThanOrEqual(3); // الأعداد + حجم الرزمة الأساسية + أحجام الرزمة
      expect(d.join('\n')).toContain('أعداد البطاقات الأساسية');
      expect(d.join('\n')).toContain('حجم الرزمة عند البداية');
    } finally { mut.peek = old; }
    expect(diffFingerprint(currentFingerprint(), base.fingerprint)).toEqual([]);
  });
});

describe('منطق التقييم الإحصائي (بيانات اصطناعية)', () => {
  const G = 20000;
  it('نتائج مطابقة لخط الأساس → سليم في كل الأحجام', () => {
    for (let n = 2; n <= 6; n++) {
      const r = evaluateSize(base, n, G, 0, winsFor(n, G, base.seatWinRate[String(n)]), G * base.meanTurns[String(n)].mean);
      expect(r.status, `${n} لاعبين`).toBe('ok');
      expect(r.messages).toEqual([]);
    }
  });
  it('انقلاب زوجية الرزمة عند لاعبين (فارق ±7 نقاط) → فشل', () => {
    const r = evaluateSize(base, 2, G, 0, winsFor(2, G, [0.43, 0.57]), G * 37.1);
    expect(r.status).toBe('fail');
    expect(r.messages.join(' ')).toContain('المقعد 1');
  });
  it('انحراف مقعد واحد 2 نقطة عند 4 لاعبين → فشل بالمقعد المعني', () => {
    const rates = [...base.seatWinRate['4']]; rates[0] -= 0.02; rates[3] += 0.02;
    const r = evaluateSize(base, 4, G, 0, winsFor(4, G, rates), G * 34.1);
    expect(r.status).toBe('fail');
    expect(r.rows[0].status).toBe('fail');
    expect(r.rows[1].status).toBe('ok');
  });
  it('انحراف متوسط (3.5 إلى 4.5 انحراف معياري) → تنبيه لا فشل', () => {
    const rates = [...base.seatWinRate['5']];
    const se = Math.sqrt(rates[0] * (1 - rates[0]) / G);
    rates[0] += 3.9 * se; rates[4] -= 3.9 * se;
    const r = evaluateSize(base, 5, G, 0, winsFor(5, G, rates), G * 31.6);
    expect(r.status).toBe('warn');
  });
  it('مباريات لاغية → فشل', () => {
    const r = evaluateSize(base, 3, G, 200, winsFor(3, G - 200, base.seatWinRate['3']), (G - 200) * 36.0);
    expect(r.status).toBe('fail');
    expect(r.messages.join(' ')).toContain('لاغية');
  });
  it('تغيّر وتيرة اللعبة (متوسط الأدوار) → فشل', () => {
    const r = evaluateSize(base, 4, G, 0, winsFor(4, G, base.seatWinRate['4']), G * 38.0);
    expect(r.status).toBe('fail');
    expect(r.messages.join(' ')).toContain('متوسط أدوار');
  });
  it('الانحراف المعروف في خط الأساس (±0.5 القديم) لا يُنذر بذاته', () => {
    const r = evaluateSize(base, 6, G, 0, winsFor(6, G, base.seatWinRate['6']), G * 29.0);
    expect(r.status).toBe('ok');
    expect(r.rows.some((x) => x.knownLegacyExceed)).toBe(true);
  });
});

describe('اختبار الأسنان: تغيير حقيقي في المحرك يلتقطه الحارس (لاعبان، عينة صغيرة)', () => {
  it('الإعداد الحالي يمرّ، وإضافة بطاقة «لمحة» واحدة (تقلب زوجية الرزمة عند لاعبين) تُفشل الحارس', () => {
    const control = runSize(2, 6000, 0, base);
    expect(control.status, control.messages.join(' | ')).not.toBe('fail');
    const mut = BASE_COUNTS as unknown as Record<string, number>;
    const old = mut.peek;
    try {
      mut.peek = old + 1; // رزمة 32 (زوجية) بدل 31
      const mutated = runSize(2, 6000, 0, base);
      expect(mutated.status, `الفارق ${mutated.spreadPP.toFixed(2)}`).toBe('fail');
    } finally { mut.peek = old; }
    expect(counts.peek).toBe(5);
  }, 120_000);
});

describe('بصمة البوت: تغيّره يُبطل المقارنة ولا يُعدّ فشل توازن', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const baselinePath = join(here, 'balance', 'baseline.json');
  const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

  it('بصمة bot.ts الحالية تطابق خط الأساس', () => {
    expect(botChangeMessage(base)).toBeNull();
  });
  it('أي تعديل في ملف البوت يُكتشف برسالة منفصلة تقول إن القياس غير قابل للمقارنة وإن التوازن لم يُثبت اختلاله', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cbbot-'));
    const copy = join(dir, 'bot.ts');
    copyFileSync(join(here, 'bot.ts'), copy);
    expect(botChangeMessage(base, copy)).toBeNull(); // نسخة مطابقة
    writeFileSync(copy, readFileSync(copy, 'utf8').replace('0.85', '0.86') + '\n// تعديل');
    expect(botFingerprint(copy)).not.toBe(base.botFingerprint!.sha256_16);
    const msg = botChangeMessage(base, copy)!;
    expect(msg).toContain('لم يعد قابلاً للمقارنة');
    expect(msg).toContain('لا يعني أن توازن اللعبة اختلّ');
    expect(msg).toContain('لا يُحدَّث تلقائياً');
  });
  it('غياب بصمة البوت من خط الأساس يُعامَل كتغيّر (لا يمرّ بصمت)', () => {
    const b = { ...base, botFingerprint: undefined };
    expect(botChangeMessage(b)).not.toBeNull();
  });
  it('القرار النهائي: تغيّر البوت → «غير قابل للمقارنة» برمز 3 حتى مع انحراف شديد، وليس فشل توازن', () => {
    expect(decideOverall({ fingerprintDiffs: [], botChanged: true, sizeStatuses: ['fail', 'warn'] })).toEqual({ overall: 'incomparable', exitCode: 3 });
    expect(decideOverall({ fingerprintDiffs: [], botChanged: false, sizeStatuses: ['ok', 'fail'] })).toEqual({ overall: 'fail', exitCode: 1 });
    expect(decideOverall({ fingerprintDiffs: [], botChanged: false, sizeStatuses: ['ok', 'warn'], strict: true })).toEqual({ overall: 'warn', exitCode: 2 });
    expect(decideOverall({ fingerprintDiffs: [], botChanged: false, sizeStatuses: ['ok', 'ok'] })).toEqual({ overall: 'ok', exitCode: 0 });
  });
  it('تغيّر البطاقات يبقى فشلاً حتى لو تغيّر البوت أيضاً (فهو لا يتعلق بالبوت)', () => {
    expect(decideOverall({ fingerprintDiffs: ['x'], botChanged: true, sizeStatuses: ['ok'] })).toEqual({ overall: 'fail', exitCode: 1 });
  });
  it('الأمر الفعلي: بصمة بوت مخالفة + نسب منحرفة → رمز 3 ورسالة منفصلة، ولا يُعدَّل أي ملف خط أساس', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cbbase-'));
    const tmpBase = join(dir, 'b.json');
    const bad = JSON.parse(JSON.stringify(base));
    bad.botFingerprint.sha256_16 = '0000000000000000';
    bad.seatWinRate['2'] = [0.8, 0.2]; // انحراف هائل مقصود
    writeFileSync(tmpBase, JSON.stringify(bad));
    const before = [sha(baselinePath), sha(tmpBase)];
    const run = (file: string) => spawnSync('npx', ['tsx', join(here, 'balance', 'guard.ts'), '--games', '400', '--sizes', '2', '--baseline', file], { encoding: 'utf8', cwd: join(here, '..', '..', '..') });
    const r = run(tmpBase);
    expect(r.status, r.stdout + r.stderr).toBe(3);
    expect(r.stdout).toContain('غير قابل للمقارنة');
    expect(r.stdout).toContain('لا يعني أن توازن اللعبة اختلّ');
    expect(r.stdout).toContain('معلوماتي، لا يُعدّ فشل توازن');
    expect(r.stdout).not.toContain('النتيجة النهائية: فشل');
    // الضابط: نفس النسب المنحرفة مع بصمة بوت صحيحة → فشل توازن حقيقي (رمز 1)
    bad.botFingerprint.sha256_16 = base.botFingerprint!.sha256_16;
    writeFileSync(tmpBase, JSON.stringify(bad));
    const r2 = run(tmpBase);
    expect(r2.status, r2.stdout).toBe(1);
    expect(r2.stdout).toContain('النتيجة النهائية: فشل');
    expect(sha(baselinePath)).toBe(before[0]); // لم يُعاد إنشاء خط الأساس
  }, 120_000);
  it('كود الحارس لا يحتوي أي كتابة ملفات (لا يعيد إنشاء خط الأساس)', () => {
    for (const f of ['lib.ts', 'run.ts', 'guard.ts']) {
      expect(readFileSync(join(here, 'balance', f), 'utf8'), f).not.toMatch(/writeFile|appendFile|renameSync|unlinkSync|createWriteStream/);
    }
  });
});
