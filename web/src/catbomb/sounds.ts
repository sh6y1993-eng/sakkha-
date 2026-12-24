/**
 * أي صوت يُسمع عند انتقال العرض العلني من حالة إلى أخرى. دالة نقية (تُختبر بلا صوت).
 * الأصوات نفسها من نظام صكّها (sound.ts) فتحترم إعدادات الصوت والمستوى عند اللاعب.
 */
import type { PublicView } from '../../../supabase/functions/_shared/catbomb/view';

export type CbSound = 'draw' | 'cover' | 'burn' | 'shield' | 'turn' | 'win' | 'penalty';

export function soundFor(prev: PublicView | null, next: PublicView, me: string): CbSound | null {
  if (!prev) return null; // أول تحميل للصفحة: لا نصدر صوتاً عن أشياء حدثت قبل دخولنا
  if (prev.phase !== 'ended' && next.phase === 'ended' && next.result) {
    if (next.result.status === 'void') return null;
    return next.result.winner === me ? 'win' : 'penalty';
  }
  const was = prev.players.find((p) => p.uid === me);
  const now = next.players.find((p) => p.uid === me);
  if (was && now && was.status === 'alive' && now.status !== 'alive') return 'burn';
  if (next.phase === 'reinsert' && prev.phase !== 'reinsert') return 'shield'; // فُكّت قنبلة
  if (next.turn?.uid === me && prev.turn?.uid !== me && next.phase === 'turn') return 'turn';
  if (next.window && !prev.window) return 'cover';
  if (next.deckCount < prev.deckCount) return 'draw';
  return null;
}
