/** منطق الواجهة الصافي (بلا React): يقرأ ما يعيده الخادم فقط ولا يقرر شيئاً من القواعد. الخادم هو الحَكَم. */
import { CARD_NAMES_AR } from '../../../supabase/functions/_shared/catbomb/constants';
import type { RoomView } from '../../../supabase/functions/_shared/catbomb/rooms';
import type { ActionCardType, CardType, CatType } from '../../../supabase/functions/_shared/catbomb/types';
import type { PublicView } from '../../../supabase/functions/_shared/catbomb/view';

export const ACTION_CARDS: readonly ActionCardType[] = ['attack', 'skip', 'shuffle', 'peek'];
export const CAT_CARDS: readonly CatType[] = ['cat_dalla', 'cat_ghutra', 'cat_pearl', 'cat_ship'];
const ORDER: CardType[] = ['defuse', 'nope', 'attack', 'skip', 'shuffle', 'peek', ...CAT_CARDS, 'bomb'];

export const isAction = (c: CardType): c is ActionCardType => (ACTION_CARDS as readonly string[]).includes(c);
export const isCat = (c: CardType): c is CatType => (CAT_CARDS as readonly string[]).includes(c);
export const cardName = (c: CardType) => CARD_NAMES_AR[c];

export interface HandGroup { card: CardType; count: number }
export function groupHand(hand: readonly CardType[]): HandGroup[] {
  const counts = new Map<CardType, number>();
  for (const c of hand) counts.set(c, (counts.get(c) ?? 0) + 1);
  return ORDER.filter((c) => counts.has(c)).map((card) => ({ card, count: counts.get(card)! }));
}

/** من صاحب آخر بطاقة في سلسلة الرد (لا يردّ المرء على بطاقته). */
export function lastWindowOwner(w: NonNullable<PublicView['window']>): string {
  return w.nopes.length ? w.nopes[w.nopes.length - 1] : w.owner;
}
/** عدد فردي من «اهدا على نفسك» = البطاقة الأصلية ملغاة. */
export const windowCancelled = (w: NonNullable<PublicView['window']>) => w.nopes.length % 2 === 1;

export interface Me { uid: string; alive: boolean; myTurn: boolean }
export function meIn(view: RoomView, uid: string): Me {
  const p = view.match?.players.find((x) => x.uid === uid);
  const alive = !!p && p.status === 'alive' && view.match?.phase !== 'ended';
  return { uid, alive, myTurn: alive && view.match?.phase === 'turn' && view.match.turn?.uid === uid };
}
export const canDraw = (view: RoomView, uid: string) => meIn(view, uid).myTurn;
export function canNope(view: RoomView, uid: string): boolean {
  const w = view.match?.window;
  const m = meIn(view, uid);
  return !!w && m.alive && view.match!.phase === 'window' && !!view.me?.hand.includes('nope') && lastWindowOwner(w) !== uid;
}
export function pairTargets(view: RoomView, uid: string): string[] {
  return (view.match?.players ?? []).filter((p) => p.uid !== uid && p.status === 'alive' && p.handCount > 0).map((p) => p.uid);
}
export const reinsertMine = (view: RoomView, uid: string) => view.match?.phase === 'reinsert' && view.match.reinsert?.uid === uid;

/** فرق الساعة (خادم − جهاز) من آخر استجابة. */
export const skew = (serverNow: number, localNow: number) => serverNow - localNow;
export const serverTime = (localNow: number, offset: number) => localNow + offset;
export const msLeft = (deadline: number | null, nowServer: number) => (deadline === null ? null : Math.max(0, deadline - nowServer));

/** أقرب موعد يحتاج حسماً من الخادم (tick)، أو null. */
export function nextDue(view: RoomView): number | null {
  const m = view.match;
  if (!m || view.status !== 'playing') return null;
  if (m.phase === 'turn') return m.clock.deadline;
  if (m.phase === 'window') return m.window?.endsAt ?? null;
  if (m.phase === 'reinsert') return m.reinsert?.endsAt ?? null;
  return null;
}

/** سجل مبسّط للأحداث العلنية يُستنتج من تغيّر الصورة العلنية بين استجابتين (لا أسرار فيه). */
export function feedFrom(prev: PublicView | null, next: PublicView, name: (uid: string) => string): string[] {
  if (!prev || prev.n !== next.n || prev.turnNo > next.turnNo) return [];
  const out: string[] = [];
  const w0 = prev.window; const w1 = next.window;
  if (w1 && (!w0 || w0.owner !== w1.owner || w0.kind !== w1.kind)) {
    out.push(w1.kind === 'pair' ? `${name(w1.owner)} لعب زوج ${cardName(w1.cards[0])}` : `${name(w1.owner)} لعب «${cardName(w1.cards[0])}»`);
  }
  if (w0 && w1 && w1.nopes.length > w0.nopes.length) for (const u of w1.nopes.slice(w0.nopes.length)) out.push(`${name(u)} ردّ بـ«اهدا على نفسك»`);
  if (w0 && !w1) out.push(windowCancelled(w0) ? `أُلغيت «${cardName(w0.cards[0])}»` : `مرّت «${cardName(w0.cards[0])}»`);
  for (const p1 of next.players) {
    const p0 = prev.players.find((x) => x.uid === p1.uid);
    if (p0 && p0.status === 'alive' && p1.status === 'bomb') out.push(`${name(p1.uid)} انفجرت عنده القنبلة`);
    if (p0 && p0.status === 'alive' && p1.status === 'withdrawn') out.push(`${name(p1.uid)} انسحب`);
  }
  if (prev.phase !== 'reinsert' && next.phase === 'reinsert' && next.reinsert) out.push(`${name(next.reinsert.uid)} سحب قنبلة وفكّها بالتفكيك`);
  if (!w0 && !w1 && next.deckCount < prev.deckCount && next.phase !== 'reinsert' && prev.turn) out.push(`${name(prev.turn.uid)} سحب`);
  if (next.turn && (!prev.turn || prev.turn.uid !== next.turn.uid) && next.phase !== 'ended') out.push(`الدور على ${name(next.turn.uid)}`);
  return out;
}
