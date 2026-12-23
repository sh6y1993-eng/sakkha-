/**
 * بوت اختبار فقط: منقول من سياسة محاكاة V1.3 (C++ في /tmp/cat_sim/sim.cpp) لإجراء اختبار الانحدار.
 * ليس جزءاً من اللعبة ولا يُنشر. النسب (85%، 90%، 3%، 70%…) تخمينات المحاكاة نفسها وليست من لاعبين حقيقيين.
 */
import {
  applyAction, checkInvariants, createMatch, tick,
} from '../../functions/_shared/catbomb/engine.ts';
import { CAT_TYPES } from '../../functions/_shared/catbomb/constants.ts';
import type { ActionResult, CardType, CbAction, CbState, Rng } from '../../functions/_shared/catbomb/types.ts';
import { seeded, uids } from './helpers.ts';

type Know = (CardType | null)[];

export interface BotGame {
  state: CbState;
  turns: number;
  voided: boolean;
  winner: string | null;
  actions: number;
  violations: string[];
}

export function playBotGame(n: number, seed: number, opts: { checkEveryAction?: boolean; onAction?: (a: CbAction, r: ActionResult) => void } = {}): BotGame {
  const botRng = seeded(seed * 7919 + 13);
  const engRng: Rng = seeded(seed * 104729 + 7);
  const U = () => botRng.float();
  const R = (k: number) => botRng.int(k);
  let now = 1_000;
  let { state } = createMatch(uids(n), engRng, now);
  const know: Record<string, Know> = {};
  for (const p of state.players) know[p.uid] = state.deck.map(() => null);
  const violations: string[] = [];
  let actions = 0;
  let lastTurnNo = -1;
  let segPlays = 0;
  let lastPos = 1;

  const apply = (a: CbAction): void => {
    const r = applyAction(state, a, now, engRng);
    absorb(r, a);
    now += 1;
  };
  const absorb = (r: ActionResult, a?: CbAction): void => {
    actions++;
    opts.onAction?.(a ?? { type: 'draw', uid: '' }, r);
    for (const ev of r.events) {
      if (ev.t === 'draw') for (const u of Object.keys(know)) know[u].shift();
      else if (ev.t === 'shuffle') for (const u of Object.keys(know)) know[u] = know[u].map(() => null);
      else if (ev.t === 'reinserted') {
        for (const u of Object.keys(know)) know[u].splice(lastPos - 1, 0, u === ev.uid ? 'bomb' : null);
      }
    }
    for (const ev of r.events) {
      if (ev.t === 'peek') r.state.players.find((q) => q.uid === ev.uid)?.peek?.forEach((c, i) => (know[ev.uid][i] = c));
    }
    state = r.state;
    if (opts.checkEveryAction) {
      const v = checkInvariants(state);
      if (v.length) violations.push(...v);
    }
  };

  const alive = () => state.players.filter((p) => p.status === 'alive');

  const decide = (): CbAction => {
    const p = state.players[state.turn.seat];
    if (state.turnNo !== lastTurnNo) { lastTurnNo = state.turnNo; segPlays = 0; }
    const draw: CbAction = { type: 'draw', uid: p.uid };
    if (segPlays >= 8) return draw;
    const ds = state.deck.length;
    const kn = ds ? know[p.uid][0] : null;
    const bombs = alive().length - 1;
    const d = ds === 0 ? 1 : kn === 'bomb' ? 1 : kn !== null ? 0 : bombs / ds;
    const has = (c: CardType) => p.hand.includes(c);
    const hasDef = has('defuse');
    const play = (card: 'attack' | 'skip' | 'shuffle' | 'peek'): CbAction => { segPlays++; return { type: 'play', uid: p.uid, card }; };
    if (has('peek') && kn === null && d >= 0.08 && U() < 0.85) return play('peek');
    if (kn === 'bomb') {
      if (!hasDef || U() < 0.5) {
        if (has('skip')) return play('skip');
        if (has('attack')) return play('attack');
        if (has('shuffle')) return play('shuffle');
      }
      return draw;
    }
    if (kn === null) {
      const thr = hasDef ? 0.3 : 0.15;
      if (d >= thr) {
        if (has('skip') && U() < Math.min(1, 2.5 * d)) return play('skip');
        if (has('attack') && U() < Math.min(1, 2 * d)) return play('attack');
      }
      if (has('attack') && d >= 0.12 && U() < 0.4) return play('attack');
    }
    if (segPlays === 0 && has('shuffle') && U() < 0.04) return play('shuffle');
    for (const cat of CAT_TYPES) {
      if (p.hand.filter((x) => x === cat).length >= 2 && U() < 0.7) {
        let best: string | null = null, bh = 0, ties = 0;
        for (const r of alive()) {
          if (r.uid === p.uid || r.hand.length === 0) continue;
          if (r.hand.length > bh) { bh = r.hand.length; best = r.uid; ties = 1; }
          else if (r.hand.length === bh && R(++ties) === 0) best = r.uid;
        }
        if (best) { segPlays++; return { type: 'pair', uid: p.uid, cat, target: best }; }
      }
    }
    return draw;
  };

  const nopeDecision = (): CbAction | null => {
    const w = state.window!;
    const owner = w.nopes.length ? w.nopes[w.nopes.length - 1] : w.base.uid;
    const base = w.base.uid;
    const baseP = state.players.find((x) => x.uid === base)!;
    let target = w.base.target;
    if (w.base.kind === 'attack') {
      for (let i = 1; i <= state.n; i++) {
        const q = state.players[(baseP.seat + i) % state.n];
        if (q.status === 'alive') { target = q.uid; break; }
      }
    }
    const strong = w.base.kind === 'attack' || w.base.kind === 'pair';
    const order = alive().filter((r) => r.uid !== owner && r.hand.includes('nope'));
    for (let i = order.length - 1; i > 0; i--) { const j = R(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
    const cancelled = w.nopes.length % 2 === 1;
    for (const r of order) {
      const dd = r.uid === base ? 0 : strong && r.uid === target ? 1 : -1;
      let act = false;
      if (dd === 1 && !cancelled) act = U() < 0.85;
      else if (dd === 0 && cancelled) act = U() < 0.9;
      else if (dd === -1 && w.nopes.length === 0) act = U() < 0.03;
      if (act) return { type: 'nope', uid: r.uid, chainLen: 1 + w.nopes.length };
    }
    return null;
  };

  for (let guard = 0; guard < 20_000 && state.phase !== 'ended'; guard++) {
    if (state.phase === 'window') {
      const a = nopeDecision();
      if (a) apply(a);
      else { now = state.window!.endsAt; absorb(tick(state, now, engRng)); }
    } else if (state.phase === 'reinsert') {
      lastPos = 1 + R(state.deck.length + 1);
      apply({ type: 'reinsert', uid: state.reinsert!.uid, position: lastPos });
    } else {
      apply(decide());
    }
  }
  return {
    state, turns: state.turnNo, voided: state.result?.status === 'void', winner: state.result?.winner ?? null, actions, violations,
  };
}
