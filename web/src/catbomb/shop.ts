/** كتالوج المتجر في الواجهة: الأسماء والمعاينة. الأسعار والملكية من الخادم وحده (supabase/.../constants.ts). */
import { SHOP_ITEMS } from '../../../supabase/functions/_shared/catbomb/constants';
import type { ShopSlot } from '../../../supabase/functions/_shared/catbomb/constants';

export type { ShopSlot };
export interface WalletView {
  coins: number;
  items: string[];
  equipped: Record<ShopSlot, string | null>;
  dailyReady: boolean;
  dailyAmount: number;
}

export const SLOT_AR: Record<ShopSlot, string> = { back: 'ظهر البطاقات', pic: 'الصور', frame: 'الإطارات', title: 'الألقاب' };
export const NAME_AR: Record<string, string> = {
  back_brass: 'نحاس الديوانية', back_night: 'ليل الصحرا', back_sand: 'سدو الرمل', back_neon: 'نيون الشارع',
  pic_bomb: 'القنبلة', pic_crown: 'التاج', pic_fire: 'الشرارة',
  frame_gold: 'إطار ذهبي', frame_flame: 'إطار ناري', frame_ice: 'إطار جليدي',
  title_king: 'ملك الفتيل', title_hunter: 'صيّاد القنابل', title_dalla: 'سيّد الدلّة', title_brave: 'ما يخاف',
};
export const PIC_GLYPH: Record<string, string> = { pic_bomb: '💣', pic_crown: '👑', pic_fire: '🔥' };
/** اللقب كما يظهر بجانب الاسم. */
export const titleText = (id: string | null | undefined) => (id ? NAME_AR[id] ?? '' : '');

export const CATALOG = SHOP_ITEMS.map((i) => ({ ...i, name: NAME_AR[i.id] }));
export const itemsOf = (slot: ShopSlot) => CATALOG.filter((i) => i.slot === slot);
