import { titleText } from '../shop';
import { useEffect, useState } from 'react';
import { NOPE_WINDOW_MS, REINSERT_MS, TURN_MS } from '../../../../supabase/functions/_shared/catbomb/constants';
import type { CardType } from '../../../../supabase/functions/_shared/catbomb/types';
import { CardBack, CardFace } from '../components/CardFace';
import { Avatar, Dialog, TimerBar } from '../components/Common';
import {
  canDraw, canNope, cardName, groupHand, isAction, isCat, lastWindowOwner, meIn, pairTargets, reinsertMine, windowCancelled,
} from '../logic';
import type { CbApp } from '../useCatBomb';

export function Match({ app }: { app: CbApp }) {
  const v = app.view!;
  const m = v.match!;
  const uid = app.uid!;
  const me = meIn(v, uid);
  const hand = v.me?.hand ?? [];
  const groups = groupHand(hand);
  const nameOf = (u: string) => v.players.find((p) => p.uid === u)?.name ?? 'لاعب';
  const avatarOf = (u: string) => v.players.find((p) => p.uid === u)?.avatar ?? 0;
  const cosOf = (u: string) => v.players.find((p) => p.uid === u)?.cos;
  const [sel, setSel] = useState<CardType | null>(null);
  const [pick, setPick] = useState(false);
  const [quit, setQuit] = useState(false);
  const [pos, setPos] = useState(1);
  const w = m.window;
  const mineReinsert = reinsertMine(v, uid);
  const myTurn = me.myTurn;
  const targets = pairTargets(v, uid);
  const selCount = sel ? hand.filter((c) => c === sel).length : 0;

  // يلغى الاختيار حين يخرج الدور من يدك أو تنفد البطاقة
  useEffect(() => { if (!myTurn || (sel && !hand.includes(sel))) setSel(null); }, [myTurn, hand, sel]);
  const slots = m.deckCount + 1;
  useEffect(() => { if (mineReinsert) setPos(Math.ceil(slots / 2)); }, [mineReinsert, slots]);

  const spectator = !me.alive && m.phase !== 'ended';
  const act = (a: object) => { setSel(null); setPick(false); void app.act(a); };

  const hint = spectator ? 'خرجت من اللعب. تتفرّج الآن على بقية المباراة.'
    : mineReinsert ? 'فكّيت القنبلة بكرت التفكيك. اختر مكان إعادتها في الرزمة.'
      : m.phase === 'reinsert' ? `${nameOf(m.reinsert!.uid)} يعيد القنبلة في مكان سرّي…`
        : m.phase === 'window' ? (canNope(v, uid) ? 'تقدر تردّ بـ«اهدا على نفسك».' : 'نافذة الرد مفتوحة.')
          : myTurn ? 'دورك: العب بطاقة فعل أو اسحب لتنهي الدور.' : `الدور على ${nameOf(m.turn!.uid)}.`;

  return (
    <main className="cb-match" data-testid="cb-match" data-phase={m.phase}>
      <header className="cb-top">
        <span className="cb-pill" data-testid="cb-room-tag">{v.code} · مباراة {v.matchNo}</span>
        {spectator && <span className="cb-pill spec" data-testid="cb-spectator">متفرّج</span>}
        <button className="cb-btn quiet small" data-testid="cb-withdraw" disabled={!me.alive || app.busy} onClick={() => setQuit(true)}>انسحاب</button>
      </header>

      <section className="cb-opps" aria-label="اللاعبون">
        {m.players.filter((p) => p.uid !== uid).map((p) => (
          <div key={p.uid} className={`cb-opp ${m.turn?.uid === p.uid ? 'cb-on-turn' : ''} ${p.status !== 'alive' ? 'out' : ''}`} data-testid={`opp-${nameOf(p.uid)}`}>
            <Avatar index={avatarOf(p.uid)} name={nameOf(p.uid)} size={36} pic={cosOf(p.uid)?.pic} frame={cosOf(p.uid)?.frame} />
            <b>{nameOf(p.uid)}{cosOf(p.uid)?.title && <small className="cb-ttl">{titleText(cosOf(p.uid)!.title)}</small>}</b>
            <span className="cb-meta">
              {p.status === 'alive' ? `${p.handCount} بطاقات` : p.status === 'bomb' ? 'انفجرت عنده' : 'انسحب'}
              {p.status === 'alive' && p.offline ? ' · منقطع' : ''}
            </span>
            {m.turn?.uid === p.uid && <i className="turn-tag">دوره</i>}
          </div>
        ))}
      </section>

      <section className="cb-table" aria-label="الطاولة">
        <CardBack count={m.deckCount} label="رزمة السحب" />
        <div className="cb-center">
          <p className="cb-turn" data-testid="cb-turn" role="status">
            {m.phase === 'turn' && m.turn ? (m.turn.uid === uid ? 'دورك' : `دور ${nameOf(m.turn.uid)}`) : m.phase === 'window' ? 'نافذة الرد' : 'إعادة القنبلة'}
            {m.phase === 'turn' && m.turn && m.turn.owed > 1 ? ` · ${m.turn.owed} أدوار` : ''}
          </p>
          {m.phase === 'turn' && <TimerBar deadline={m.clock.deadline} offset={app.offset} total={TURN_MS} label="مهلة الدور" />}
          {m.phase === 'window' && w && (
            <div className="cb-window" data-testid="cb-window">
              <p>{nameOf(w.owner)} لعب {w.kind === 'pair' ? `زوج «${cardName(w.cards[0])}»${w.target ? ` على ${nameOf(w.target)}` : ''}` : `«${cardName(w.cards[0])}»`}</p>
              <p className={`out ${windowCancelled(w) ? 'no' : 'yes'}`} data-testid="cb-window-outcome">
                {w.nopes.length ? `ردود: ${w.nopes.length} · ${windowCancelled(w) ? 'سيُلغى الفعل' : 'سيمضي الفعل'}` : 'سيمضي الفعل ما لم يردّ أحد'}
                {w.nopes.length ? ` (آخر رد: ${nameOf(lastWindowOwner(w))})` : ''}
              </p>
              <TimerBar deadline={w.endsAt} offset={app.offset} total={NOPE_WINDOW_MS} label="نافذة الرد" />
              {canNope(v, uid) && <button className="cb-btn gold" data-testid="cb-nope" disabled={app.busy} onClick={() => act({ type: 'nope', chainLen: 1 + w.nopes.length })}>اهدا على نفسك</button>}
            </div>
          )}
          {m.phase === 'reinsert' && m.reinsert && (
            <div className="cb-reinsert" data-testid="cb-reinsert">
              <TimerBar deadline={m.reinsert.endsAt} offset={app.offset} total={REINSERT_MS} label="مهلة الإعادة" />
              {mineReinsert && (
                <>
                  <label className="cb-field">
                    <span>الموضع: {pos === 1 ? 'الأعلى (السحبة الجاية)' : pos === slots ? 'الأسفل' : `بعد ${pos - 1} بطاقات`}</span>
                    <input type="range" data-testid="cb-pos" min={1} max={slots} value={pos} onChange={(e) => setPos(Number(e.target.value))} />
                  </label>
                  <div className="cb-row">
                    <button className="cb-btn small" onClick={() => setPos(1)}>الأعلى</button>
                    <button className="cb-btn small" onClick={() => setPos(Math.ceil(slots / 2))}>الوسط</button>
                    <button className="cb-btn small" onClick={() => setPos(slots)}>الأسفل</button>
                  </div>
                  <button className="cb-btn gold" data-testid="cb-reinsert-confirm" disabled={app.busy} onClick={() => act({ type: 'reinsert', position: pos })}>أعد القنبلة هنا</button>
                </>
              )}
            </div>
          )}
        </div>
        <div className="cb-discard" aria-label="كومة الرمي">
          {m.discard.length ? <CardFace type={m.discard[m.discard.length - 1]} small /> : <span className="cb-card empty small"><span className="nm">فاضية</span></span>}
          <small>{m.discard.length} مرميّة</small>
        </div>
      </section>

      <p className="cb-hint" role="status" data-testid="cb-hint">{hint}</p>
      <ul className="cb-feed" aria-live="polite" aria-label="آخر ما جرى">{app.feed.slice(-3).map((l, i) => <li key={`${i}${l}`}>{l}</li>)}</ul>

      {v.me?.peek && (
        <section className="cb-peek" data-testid="cb-peek" aria-label="نتيجة اللمحة">
          <h2>لمحتك: أعلى الرزمة</h2>
          <div className="cb-cards">{v.me.peek.map((c, i) => <CardFace key={i} type={c} small />)}</div>
          <small>الأولى هي السحبة الجاية. تبطل اللمحة لو انخلطت الرزمة.</small>
        </section>
      )}

      {!spectator && (
        <section className="cb-hand" aria-label="يدك" data-testid="cb-hand">
          <div className="cb-cards">
            {groups.map((g) => (
              <CardFace key={g.card} type={g.card} count={g.count} selected={sel === g.card}
                disabled={!myTurn || !(isAction(g.card) || (isCat(g.card) && g.count >= 2))}
                onClick={() => setSel(sel === g.card ? null : g.card)} />
            ))}
          </div>
        </section>
      )}

      {!spectator && (
        <footer className="cb-actions">
          <button className="cb-btn gold" data-testid="cb-draw" disabled={!canDraw(v, uid) || app.busy} onClick={() => act({ type: 'draw' })}>اسحب</button>
          {sel && isAction(sel) && (
            <button className="cb-btn emerald" data-testid="cb-play" disabled={!myTurn || app.busy} onClick={() => act({ type: 'play', card: sel })}>العب «{cardName(sel)}»</button>
          )}
          {sel && isCat(sel) && selCount >= 2 && (
            <button className="cb-btn emerald" data-testid="cb-pair" disabled={!myTurn || app.busy || !targets.length} onClick={() => setPick(true)}>
              زوج «{cardName(sel)}» (اسرق)
            </button>
          )}
        </footer>
      )}

      {pick && sel && isCat(sel) && (
        <Dialog title="اسرق من مين؟" onClose={() => setPick(false)}>
          <p className="cb-note">تُسحب لك بطاقة عشوائية من يد اللاعب، ويمكنه الرد على الزوج.</p>
          <div className="cb-col">
            {targets.map((t) => (
              <button key={t} className="cb-btn" data-testid={`target-${nameOf(t)}`} onClick={() => act({ type: 'pair', cat: sel, target: t })}>
                {nameOf(t)} ({m.players.find((p) => p.uid === t)!.handCount} بطاقات)
              </button>
            ))}
            <button className="cb-btn quiet" onClick={() => setPick(false)}>إلغاء</button>
          </div>
        </Dialog>
      )}
      {quit && (
        <Dialog title="تنسحب من المباراة؟" onClose={() => setQuit(false)}>
          <p>تطلع من اللعب الآن ولا تحصل على أي خبرة، وتكمل المباراة لمن بقي.</p>
          <div className="cb-row">
            <button className="cb-btn danger" data-testid="cb-withdraw-confirm" onClick={() => { setQuit(false); act({ type: 'withdraw' }); }}>نعم، انسحب</button>
            <button className="cb-btn" onClick={() => setQuit(false)}>أكمل اللعب</button>
          </div>
        </Dialog>
      )}
    </main>
  );
}
