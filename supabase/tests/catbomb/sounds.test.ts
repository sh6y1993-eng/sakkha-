/** أي صوت يصدر عند انتقال العرض العلني (دالة نقية). */
import { describe, expect, it } from 'vitest';
import { soundFor } from '../../../web/src/catbomb/sounds';
import type { PublicView } from '../../functions/_shared/catbomb/view';

const base = (over: Partial<PublicView> = {}): PublicView => ({
  n: 1, phase: 'turn',
  players: [
    { uid: 'me', seat: 0, status: 'alive', handCount: 5, exitIndex: null, offline: false },
    { uid: 'ot', seat: 1, status: 'alive', handCount: 5, exitIndex: null, offline: false },
  ],
  deckCount: 20, discard: [], turn: { uid: 'ot', owed: 1 }, clock: { deadline: null, frozenMs: null },
  window: null, reinsert: null, exits: [], turnNo: 1, result: null, ...over,
} as PublicView);

describe('أصوات لي فجّرها', () => {
  it('لا صوت عند أول تحميل', () => expect(soundFor(null, base(), 'me')).toBeNull());
  it('دوري يبدأ: turn', () => expect(soundFor(base(), base({ turn: { uid: 'me', owed: 1 } }), 'me')).toBe('turn'));
  it('دور غيري لا يُسمع', () => expect(soundFor(base({ turn: { uid: 'me', owed: 1 } }), base(), 'me')).toBeNull());
  it('سحب أحدهم بطاقة: draw', () => expect(soundFor(base(), base({ deckCount: 19 }), 'me')).toBe('draw'));
  it('انفجرت فيّ: burn', () => {
    const next = base(); next.players[0] = { ...next.players[0], status: 'exploded' as never };
    expect(soundFor(base(), next, 'me')).toBe('burn');
  });
  it('فكّ قنبلة: shield', () => expect(soundFor(base(), base({ phase: 'reinsert' }), 'me')).toBe('shield'));
  it('فتح نافذة رد: cover', () => {
    const w = { kind: 'skip', owner: 'ot', cards: ['skip'], target: null, nopes: [], endsAt: 1 } as never;
    expect(soundFor(base(), base({ phase: 'window', window: w }), 'me')).toBe('cover');
  });
  it('فوزي: win، وخسارتي: penalty، والمباراة الملغاة بلا صوت', () => {
    const res = (winner: string | null, status: 'won' | 'void') => base({ phase: 'ended', result: { status, winner, outcomes: {}, xpEligible: true } as never });
    expect(soundFor(base(), res('me', 'won'), 'me')).toBe('win');
    expect(soundFor(base(), res('ot', 'won'), 'me')).toBe('penalty');
    expect(soundFor(base(), res(null, 'void'), 'me')).toBeNull();
  });
  it('لا يتكرر الصوت إن بقي العرض كما هو', () => expect(soundFor(base(), base(), 'me')).toBeNull());
});
