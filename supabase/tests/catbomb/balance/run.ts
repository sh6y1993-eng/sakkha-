/** تشغيل مباريات البوت على المحرك الحقيقي وتجميع انتصارات كل مقعد (حتمي: بذور ثابتة). */
import { playBotGame } from '../bot.ts';
import { evaluateSize, loadBaseline } from './lib.ts';
import type { Baseline, SizeResult } from './lib.ts';

export function runSize(n: number, games: number, seedOffset = 0, base: Baseline = loadBaseline()): SizeResult {
  const wins: number[] = Array(n).fill(0);
  let voids = 0, turnsSum = 0;
  for (let g = 1; g <= games; g++) {
    const r = playBotGame(n, 9_100_000 * n + seedOffset + g);
    if (r.voided) { voids++; continue; }
    turnsSum += r.turns;
    const seat = r.state.players.findIndex((p) => p.uid === r.winner);
    if (seat >= 0) wins[seat]++;
  }
  return evaluateSize(base, n, games, voids, wins, turnsSum);
}
