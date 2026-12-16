import { CHAT_PHRASES } from '../../supabase/functions/_shared/engine/table';
import type { Card, GameEvent, SpecialKind } from '../../supabase/functions/_shared/engine/types';
export type { Card, GameEvent, SpecialCard, SpecialKind, Slot, PlayerStats } from '../../supabase/functions/_shared/engine/types';
export type { PublicMatch } from '../../supabase/functions/_shared/engine/view';
export type { Room } from '../../supabase/functions/_shared/service';

export type LogEvent = GameEvent & { n: number; at: number };

export const SPECIAL: Record<SpecialKind, { name: string; code: string; hint: string }> = {
  joker: { name: 'الجوكر', code: 'JOKER', hint: 'اختر خانة فارغة في لوحتك' },
  burn: { name: 'الحرق', code: 'BURN', hint: 'اختر رقماً في لوحة خصمك' },
  shield: { name: 'الحماية', code: 'SHIELD', hint: 'يظهر لك خيارها عند المكرر أو الحرق' },
  killer: { name: 'قاتل الجوكر', code: 'JOKER KILLER', hint: 'اختر جوكراً في لوحة خصمك' },
};

export const cardName = (c: Card) => (c.kind === 'number' ? `الرقم ${c.value}` : SPECIAL[c.kind].name);
export const kwd = (n: number) => `${n} د.ك`;

export function describeEvent(e: GameEvent, name: (uid: string) => string): string {
  switch (e.type) {
    case 'start': return `بدأت المباراة، والبداية عند ${name(e.first)}`;
    case 'draw-number': return `${name(e.by)}: سحب الرقم ${e.value}`;
    case 'draw-special': return `${name(e.by)}: سحب بطاقة خاصة`;
    case 'cover': return `${name(e.by)}: غطّى الخانة ${e.slot + 1}`;
    case 'joker': return `${name(e.by)}: وضع الجوكر على ${e.slot + 1}`;
    case 'burn-attempt': return `${name(e.by)}: لعب الحرق على الرقم ${e.slot + 1} عند ${name(e.target)}`;
    case 'burned': return `انحرق الرقم ${e.slot + 1} من لوحة ${name(e.target)}`;
    case 'killer': return `${name(e.by)}: ألغى جوكر ${name(e.target)} من الخانة ${e.slot + 1}`;
    case 'shield': return `${name(e.by)}: استخدم الحماية على ${e.slot + 1}`;
    case 'shield-declined': return `${name(e.by)}: رفض استخدام الحماية`;
    case 'penalty': return `رقم مكرر! ${name(e.by)} عليه ${kwd(e.amount)}`;
    case 'timeout': return `${name(e.by)}: انتهى وقته`;
    case 'chat': return `${name(e.by)}: ${CHAT_PHRASES[e.phrase] ?? ''}`;
    case 'end': return e.reason === 'abandoned' ? 'انتهت المباراة بمغادرة أحد اللاعبين'
      : e.winner ? `صكّها ${name(e.winner)}!` : 'انتهت المباراة بالتعادل';
  }
}
