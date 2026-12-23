/**
 * انحدار إحصائي: ينفّذ المحرك الحقيقي ببوت منقول من محاكاة القواعد ويقارن بنتائج إعادة المحاكاة V1.4.
 * تحذير: التطابق دليل على أن «التنفيذ يطابق المحاكاة» فقط، وليس دليلاً على جودة القواعد.
 * أي فرق كبير يعني خطأ في المحرك أو في نقل سياسة البوت، ولا يُحدَّد أيهما إلا بالفحص.
 */
import { describe, expect, it } from 'vitest';
import { playBotGame } from './bot.ts';

/**
 * متوسط عدد خطوات الدور من إعادة محاكاة V1.4 (C++، 100,000 مباراة لكل حجم، 4 تصاميم قطط × 4 = 16 قطة).
 * مرجع المحاكاة: /tmp/cat_sim2 (خارج المشروع). المحاكاة نفسها بتصاميمها الخمسة تعيد أرقام V1.3 (40.6/39.7/37.9/35.5/32.9).
 */
const DOC: Record<number, { mean: number; sd: number }> = {
  2: { mean: 37.1, sd: 7.8 }, 3: { mean: 36.0, sd: 4.1 }, 4: { mean: 34.1, sd: 2.6 }, 5: { mean: 31.6, sd: 1.9 }, 6: { mean: 29.0, sd: 1.5 },
};
const G = 3000;

describe(`انحدار مقابل محاكاة V1.4 (${G} مباراة لكل حجم)`, () => {
  for (const n of [2, 3, 4, 5, 6]) {
    it(`${n} لاعبين: متوسط الأدوار قريب من الوثيقة، صفر لاغية، والمقعد الأول عادل`, () => {
      let sum = 0, sum2 = 0, voids = 0, seat0 = 0;
      for (let g = 1; g <= G; g++) {
        const r = playBotGame(n, 1_000_000 * n + g);
        if (r.voided) { voids++; continue; }
        sum += r.turns;
        sum2 += r.turns * r.turns;
        if (r.state.players[0].uid === r.winner) seat0++;
      }
      const ok = G - voids;
      const mean = sum / ok;
      const sd = Math.sqrt(sum2 / ok - mean * mean);
      const se = DOC[n].sd / Math.sqrt(ok);
      console.log(`N=${n}: متوسط ${mean.toFixed(2)} (المحاكاة ${DOC[n].mean}) sd ${sd.toFixed(1)} (المحاكاة ${DOC[n].sd}) مقعد1 ${(seat0 / ok * 100).toFixed(1)}% لاغية ${voids}`);
      expect(voids).toBe(0);
      expect(Math.abs(mean - DOC[n].mean)).toBeLessThan(4 * se + 0.4);
      expect(Math.abs(sd - DOC[n].sd)).toBeLessThan(DOC[n].sd * 0.15 + 0.3);
      const p0 = seat0 / ok;
      expect(Math.abs(p0 - 1 / n)).toBeLessThan(4 * Math.sqrt((1 / n) * (1 - 1 / n) / ok));
    }, 120_000);
  }
});
