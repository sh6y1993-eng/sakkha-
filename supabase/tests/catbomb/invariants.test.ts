import { describe, expect, it } from 'vitest';
import { CAT_TYPES } from '../../functions/_shared/catbomb/constants.ts';
import { applyAction, checkInvariants, createMatch, setOffline, tick } from '../../functions/_shared/catbomb/engine.ts';
import { CbError } from '../../functions/_shared/catbomb/types.ts';
import type { CbAction, CbEvent, CbState } from '../../functions/_shared/catbomb/types.ts';
import { publicView } from '../../functions/_shared/catbomb/view.ts';
import { playBotGame } from './bot.ts';
import { seeded, uids } from './helpers.ts';

/** مفاتيح مسموحة لكل حدث علني: أي حقل إضافي (موضع، بطاقة مسروقة، نتيجة لمحة...) يفشل الاختبار. */
const ALLOWED: Record<CbEvent['t'], string[]> = {
  start: ['t', 'seats', 'firstUid'], play: ['t', 'uid', 'card'], pair: ['t', 'uid', 'cat', 'target'], nope: ['t', 'uid'],
  window_closed: ['t', 'cancelled'], attack: ['t', 'uid', 'target', 'turns'], skip: ['t', 'uid'], shuffle: ['t', 'uid'],
  peek: ['t', 'uid'], steal: ['t', 'uid', 'from'], steal_failed: ['t', 'uid', 'from'], draw: ['t', 'uid', 'forced'],
  bomb: ['t', 'uid'], defuse: ['t', 'uid'], reinserted: ['t', 'uid', 'forced'], exploded: ['t', 'uid'],
  withdrew: ['t', 'uid', 'kind'], timeout: ['t', 'uid'], turn: ['t', 'uid', 'owed'], end: ['t', 'status', 'winner'],
};

describe('ثوابت عبر آلاف الحركات (بوت الاختبار)', () => {
  for (const n of [2, 3, 4, 5, 6]) {
    it(`${n} لاعبين: لا انتهاك بعد أي حركة، ولا لاغية، ولا رزمة فارغة`, () => {
      let voids = 0;
      for (let g = 1; g <= 150; g++) {
        const r = playBotGame(n, 50_000 + g, { checkEveryAction: true });
        expect(r.violations, `بذرة ${50_000 + g}`).toEqual([]);
        if (r.voided) voids++;
        expect(r.state.phase).toBe('ended');
        expect(r.state.players.filter((p) => p.status === 'alive')).toHaveLength(1);
        expect(r.state.result?.winner).toBe(r.state.players.find((p) => p.status === 'alive')!.uid);
        expect(r.state.result?.xpEligible).toBe(true); // بوت بلا انسحاب: كل الخروج بقنابل
        expect(r.state.exits).toHaveLength(n - 1);
      }
      expect(voids).toBe(0);
    });
  }
  it('حتمية: نفس البذرة تعطي نفس النتيجة', () => {
    const a = playBotGame(4, 777);
    const b = playBotGame(4, 777);
    expect(a.state).toEqual(b.state);
  });
});

describe('تسرّب المعلومات', () => {
  it('كل الأحداث العلنية في مباريات كاملة ضمن المفاتيح المسموحة فقط', () => {
    for (let g = 1; g <= 60; g++) {
      playBotGame(2 + (g % 5), 9_000 + g, {
        onAction: (_a, r) => {
          for (const e of r.events) {
            expect(Object.keys(e).every((k) => ALLOWED[e.t].includes(k)), JSON.stringify(e)).toBe(true);
          }
          // الرسائل الخاصة تذهب لصاحبها فقط: لمحة→المستدعي، سرقة→السارق والضحية
          for (const m of r.private) expect(typeof m.to).toBe('string');
        },
      });
    }
  });
  it('الصورة العلنية لا تتغير إن تغيّر ترتيب الرزمة أو تبدّلت محتويات الأيدي مع ثبات أعدادها', () => {
    for (let seed = 1; seed < 25; seed++) {
      const { state } = createMatch(uids(2 + (seed % 5)), seeded(seed), 0);
      const base = JSON.stringify(publicView(state));
      const rnd = seeded(seed + 1000);
      // ترتيب رزمة مختلف
      const shuffled: CbState = structuredClone(state);
      for (let i = shuffled.deck.length - 1; i > 0; i--) {
        const j = rnd.int(i + 1);
        [shuffled.deck[i], shuffled.deck[j]] = [shuffled.deck[j], shuffled.deck[i]];
      }
      expect(JSON.stringify(publicView(shuffled))).toBe(base);
      // تبديل بطاقات بين الأيدي
      const swapped: CbState = structuredClone(state);
      const [a, b] = [swapped.players[0], swapped.players[1]];
      [a.hand[1], b.hand[1]] = [b.hand[1], a.hand[1]];
      expect(JSON.stringify(publicView(swapped))).toBe(base);
    }
  });
  it('قنبلة معادة: الصورة العلنية متطابقة أياً كان الموضع المختار', () => {
    const mkState = () => {
      const { state } = createMatch(uids(2), seeded(3), 0);
      state.players[0].hand = state.players[0].hand.filter((c) => c !== 'defuse').concat('defuse');
      return state;
    };
    const a = mkState();
    a.deck = ['bomb', ...a.deck.filter((c) => c !== 'bomb')];
    const drew = applyAction(a, { type: 'draw', uid: a.players[0].uid }, 1, seeded(1)).state;
    const pubs = new Set<string>();
    for (const pos of [1, 5, drew.deck.length + 1]) {
      const r = applyAction(drew, { type: 'reinsert', uid: a.players[0].uid, position: pos }, 2, seeded(1));
      pubs.add(JSON.stringify(publicView(r.state)) + JSON.stringify(r.events));
    }
    expect(pubs.size).toBe(1);
  });
});

describe('عشوائي مختلط (حركات صحيحة وخاطئة وانقطاع وانسحاب ومهل)', () => {
  it('لا استثناء غير متوقع ولا انتهاك ثوابت عبر مباريات مضطربة', () => {
    let applied = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const g = seeded(seed * 31);
      const n = 2 + g.int(5);
      let { state } = createMatch(uids(n), g, 0);
      let now = 0;
      for (let step = 0; step < 500 && state.phase !== 'ended'; step++) {
        now += g.int(4000);
        const u = uids(n)[g.int(n)];
        const roll = g.int(100);
        try {
          if (roll < 4) state = setOffline(state, u, now, g.int(2) === 0, g).state;
          else if (roll < 12) state = tick(state, now, g).state;
          else {
            const hand = state.players.find((p) => p.uid === u)!.hand;
            let a: CbAction;
            const k = g.int(7);
            if (k === 0) a = { type: 'draw', uid: u };
            else if (k === 1) {
              const own = hand.filter((c) => c === 'attack' || c === 'skip' || c === 'shuffle' || c === 'peek');
              a = { type: 'play', uid: u, card: (own.length ? own[g.int(own.length)] : 'attack') as 'attack' };
            }
            else if (k === 2) a = { type: 'nope', uid: u, chainLen: 1 + (state.window?.nopes.length ?? 0) };
            else if (k === 3) a = { type: 'reinsert', uid: u, position: 1 + g.int(state.deck.length + 2) };
            else if (k === 4) {
              const cats = CAT_TYPES.filter((c) => hand.filter((x) => x === c).length >= 2);
              a = { type: 'pair', uid: u, cat: cats.length ? cats[g.int(cats.length)] : CAT_TYPES[g.int(5)], target: uids(n)[g.int(n)] };
            }
            else if (k === 5 && g.int(60) === 0) a = { type: 'withdraw', uid: u };
            else a = { type: 'draw', uid: u };
            const r = applyAction(state, a, now, g);
            state = r.state;
            applied++;
            for (const e of r.events) expect(Object.keys(e).every((kk) => ALLOWED[e.t].includes(kk))).toBe(true);
          }
        } catch (e) {
          if (!(e instanceof CbError)) throw e;
        }
        expect(checkInvariants(state), `بذرة ${seed} خطوة ${step}`).toEqual([]);
        expect(JSON.stringify(publicView(state))).not.toMatch(/"peek":|"hand":|"deck":/);
      }
    }
    expect(applied).toBeGreaterThan(5000);
    console.log(`حركات مقبولة في الاختبار العشوائي: ${applied}`);
  });
});
