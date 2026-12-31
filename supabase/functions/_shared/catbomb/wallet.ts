/**
 * خدمة العملات والمتجر: رصيد اللاعب، المكافأة اليومية، الشراء، التجهيز.
 * الخادم وحده يغيّر الرصيد: العميل لا يرسل مبلغاً ولا سعراً أبداً، فقط اسم العنصر.
 * أمان التزامن: كل عملية معاملة واحدة فوق CbStore (SERIALIZABLE في Postgres) والسجل المفتاحي (لاعب، مرجع) يمنع التكرار.
 */
import {
  COINS_COMPLETED, COINS_DAILY, COINS_START, COINS_WIN, KUWAIT_UTC_OFFSET_MS, SHOP_ITEMS, SHOP_SLOTS,
} from './constants.ts';
import type { ShopItemId, ShopSlot } from './constants.ts';
import type { CbStore } from './store.ts';
import { CbError } from './types.ts';
import type { PlayerOutcome } from './types.ts';

export type Equipped = Partial<Record<ShopSlot, string | null>>;
export interface WalletView {
  coins: number;
  items: string[];
  equipped: Record<ShopSlot, string | null>;
  /** هل المكافأة اليومية متاحة الآن (لم تُستلم بعد في يوم الكويت الحالي). */
  dailyReady: boolean;
  dailyAmount: number;
}
interface WalletDoc { coins: number; started: boolean; daily: string | null; items: string[]; equipped: Equipped }

const err = (code: string, message: string, data?: Record<string, unknown>) =>
  Object.assign(new CbError(code, message), data ? { data } : {});

/** عملات مباراة منتهية للاعب (نفس أهلية الخبرة؛ الملغاة والمنسحب بلا عملات). */
export function coinsFor(o: PlayerOutcome, xpEligible: boolean): number {
  if (o.result === 'void' || o.withdrew) return 0;
  if (o.result === 'win') return xpEligible ? COINS_WIN : 0;
  return COINS_COMPLETED;
}

export const kuwaitDay = (now: number) => new Date(now + KUWAIT_UTC_OFFSET_MS).toISOString().slice(0, 10);
export const coinRefs = { start: 'start', match: (id: string) => `match:${id}`, daily: (day: string) => `daily:${day}`, buy: (id: string) => `buy:${id}` };
const ITEM = new Map<string, { slot: ShopSlot; price: number }>(SHOP_ITEMS.map((i) => [i.id, i]));

export class CbWalletService {
  constructor(private d: { store: CbStore; now: () => number }) {}

  private view(w: WalletDoc, now: number): WalletView {
    const eq = (s: ShopSlot) => (w.equipped[s] && w.items.includes(w.equipped[s]!) ? w.equipped[s]! : null);
    return {
      coins: w.coins, items: w.items,
      equipped: { back: eq('back'), pic: eq('pic'), frame: eq('frame'), title: eq('title') },
      dailyReady: w.daily !== kuwaitDay(now), dailyAmount: COINS_DAILY,
    };
  }

  /** المحفظة؛ أول قراءة للاعب تمنحه الرصيد الابتدائي (مرة واحدة بالمفتاح start). */
  async get(uid: string): Promise<WalletView> {
    const now = this.d.now();
    return this.d.store.run(async (tx) => {
      const w = (await tx.get<WalletDoc>(`cbWallet/${uid}`)) as WalletDoc;
      if (!w.started) {
        tx.set(`cbCoin/${uid}/${coinRefs.start}`, { amount: COINS_START, at: now });
        return this.view({ ...w, coins: w.coins + COINS_START, started: true }, now);
      }
      return this.view(w, now);
    });
  }

  async claimDaily(uid: string): Promise<WalletView & { gained: number }> {
    const now = this.d.now();
    return this.d.store.run(async (tx) => {
      let w = (await tx.get<WalletDoc>(`cbWallet/${uid}`)) as WalletDoc;
      if (!w.started) {
        tx.set(`cbCoin/${uid}/${coinRefs.start}`, { amount: COINS_START, at: now });
        w = { ...w, coins: w.coins + COINS_START, started: true };
      }
      const day = kuwaitDay(now);
      if (w.daily === day) throw err('daily-taken', 'استلمت مكافأة اليوم، تعال بكرة');
      tx.set(`cbCoin/${uid}/${coinRefs.daily(day)}`, { amount: COINS_DAILY, at: now });
      return { ...this.view({ ...w, coins: w.coins + COINS_DAILY, daily: day }, now), gained: COINS_DAILY };
    });
  }

  async buy(uid: string, rawItem: unknown): Promise<WalletView> {
    const now = this.d.now();
    const item = typeof rawItem === 'string' ? ITEM.get(rawItem) : undefined;
    if (!item) throw err('bad-item', 'هذا العنصر غير موجود في المتجر');
    const id = rawItem as ShopItemId;
    return this.d.store.run(async (tx) => {
      let w = (await tx.get<WalletDoc>(`cbWallet/${uid}`)) as WalletDoc;
      if (!w.started) {
        tx.set(`cbCoin/${uid}/${coinRefs.start}`, { amount: COINS_START, at: now });
        w = { ...w, coins: w.coins + COINS_START, started: true };
      }
      if (w.items.includes(id)) throw err('owned', 'تملك هذا العنصر من قبل');
      if (w.coins < item.price) throw err('poor', `ينقصك ${item.price - w.coins} عملة`, { missing: item.price - w.coins });
      tx.set(`cbCoin/${uid}/${coinRefs.buy(id)}`, { amount: -item.price, at: now });
      return this.view({ ...w, coins: w.coins - item.price, items: [...w.items, id] }, now);
    });
  }

  /** تجهيز عنصر مملوك في خانته، أو إزالته (item = null) والعودة للشكل الأصلي. */
  async equip(uid: string, rawSlot: unknown, rawItem: unknown): Promise<WalletView> {
    const now = this.d.now();
    if (typeof rawSlot !== 'string' || !SHOP_SLOTS.includes(rawSlot as ShopSlot)) throw err('bad-slot', 'خانة غير معروفة');
    const slot = rawSlot as ShopSlot;
    if (rawItem !== null && rawItem !== undefined && (typeof rawItem !== 'string' || ITEM.get(rawItem)?.slot !== slot)) {
      throw err('bad-item', 'هذا العنصر لا يناسب هذه الخانة');
    }
    return this.d.store.run(async (tx) => {
      const w = (await tx.get<WalletDoc>(`cbWallet/${uid}`)) as WalletDoc;
      if (typeof rawItem === 'string' && !w.items.includes(rawItem)) throw err('not-owned', 'اشترِ العنصر أولاً');
      const equipped: Equipped = { ...w.equipped, [slot]: (rawItem as string | null | undefined) ?? null };
      tx.set(`cbEquip/${uid}`, { back: equipped.back ?? null, pic: equipped.pic ?? null, frame: equipped.frame ?? null, title: equipped.title ?? null });
      return this.view({ ...w, equipped }, now);
    });
  }
}
