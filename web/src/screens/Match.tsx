import { useEffect, useRef, useState } from 'react';
import { type Fx } from '../components/Board';
import { CardFace } from '../components/Card';
import { Dialog } from '../components/Dialog';
import { Accounts, EventLog } from '../components/Panels';
import { describeEvent, kwd, SPECIAL, type LogEvent, type PublicMatch, type Slot, type SpecialCard } from '../model';
import { updateSettings, useSettings } from '../settings';
import { play } from '../sound';
import { CHAT_PHRASES, MATCH_MS, TURN_MS } from '../../../supabase/functions/_shared/engine/table';
import type { Action } from '../../../supabase/functions/_shared/engine/types';
import { Rules } from './Rules';
import { AVATARS } from './Login';

export function Match({ ai = false, match, events, hand, me, avatars, connected, busy, onAction, onLeave, onTimeout, onEnd, onChat }: {
  ai?: boolean; avatars?: Record<string, number>; onEnd: () => void; onTimeout: (version: number) => void; onChat: (phrase: number) => Promise<unknown>; match: PublicMatch; events: LogEvent[]; hand: SpecialCard[]; me: string; connected: boolean; busy: boolean;
  onAction: (a: Action) => void; onLeave: () => void;
}) {
  const other = match.players.find((p) => p !== me)!;
  const name = (p: string) => match.names[p];
  const myTurn = match.turn === me && !match.pending && match.status === 'playing';
  const [picked, setPicked] = useState<SpecialCard | null>(null);
  const [panel, setPanel] = useState<'rules' | 'leave' | 'log' | 'menu' | 'chat' | null>(null);
  // قواعد اللعبة تظهر مرة قبل أن تبدأ المباراة (لا تظهر عند إعادة تحميل مباراة جارية)
  const [intro, setIntro] = useState(() => match.status === 'playing' && match.version <= 1);
  const [fx, setFx] = useState<Fx[]>([]);
  const settings = useSettings();

  // عدّاد الدور: يبدأ محلياً من لحظة وصول كل نسخة جديدة، والخادم هو من يقرّر انتهاء الوقت فعلاً
  const [left, setLeft] = useState(TURN_MS);
  useEffect(() => {
    if (match.status !== 'playing') return;
    const start = Date.now();
    setLeft(TURN_MS);
    let lastTry = 0;
    const t = setInterval(() => {
      const rest = Math.max(0, TURN_MS - (Date.now() - start));
      setLeft(rest);
      // بعد 0:00 نعيد طلب التمرير كل ثانية حتى يقبله الخادم (قد يتأخر ثانية عن ساعة هذا الجهاز)
      if (rest === 0 && Date.now() - lastTry > 1000) { lastTry = Date.now(); onTimeout(match.version); }
    }, 250);
    return () => clearInterval(t);
  }, [match.version, match.status]);

  // ساعة المباراة كلها (5 دقائق): عند 0:00 يُعلن الخادم النتيجة (يُعاد الطلب كل ثانية حتى يقبله)
  const [mleft, setMleft] = useState(MATCH_MS);
  useEffect(() => {
    if (match.status !== 'playing') return;
    const base = match.endsAt && match.deadline ? Math.min(MATCH_MS, match.endsAt - (match.deadline - TURN_MS)) : MATCH_MS;
    const start = Date.now();
    setMleft(base);
    let lastTry = 0;
    const t = setInterval(() => {
      const rest = Math.max(0, base - (Date.now() - start));
      setMleft(rest);
      if (rest === 0 && Date.now() - lastTry > 1000) { lastTry = Date.now(); onEnd(); }
    }, 500);
    return () => clearInterval(t);
  }, [match.version, match.status]);
  const clock = `${Math.floor(Math.ceil(mleft / 1000) / 60)}:${String(Math.ceil(mleft / 1000) % 60).padStart(2, '0')}`;

  // فقاعات المحادثة: من الأحداث الجديدة فقط
  const [bubbles, setBubbles] = useState<{ key: number; by: string; text: string }[]>([]);
  const chatSeen = useRef<number | null>(null);
  useEffect(() => {
    if (!events.length) return;
    const max = Math.max(...events.map((e) => e.n));
    const from = chatSeen.current;
    chatSeen.current = max;
    if (from === null) return;
    const fresh = events.filter((e) => e.n > from && e.type === 'chat') as (LogEvent & { type: 'chat' })[];
    if (!fresh.length) return;
    const add: { key: number; by: string; text: string }[] = fresh.map((e) => ({ key: e.n, by: e.by, text: CHAT_PHRASES[e.phrase] ?? '' }));
    setBubbles((b) => [...b.filter((x) => !add.some((a) => a.by === x.by)), ...add]);
    setTimeout(() => setBubbles((b) => b.filter((x) => !add.includes(x))), 4000);
  }, [events]);
  const [chatMsg, setChatMsg] = useState('');
  const say = async (i: number) => {
    setChatMsg('');
    try { await onChat(i); setPanel(null); } catch (e) { setChatMsg((e as Error).message || 'تعذّر الإرسال'); }
  };

  useEffect(() => setPicked(null), [match.version]);

  // المؤثرات تُشتق من الأحداث الجديدة فقط (لا تُعاد عند إعادة التحميل)
  const seen = useRef<number | null>(null);
  const lastCard = useRef<Record<string, Slot>>({});
  useEffect(() => {
    if (!events.length) return;
    const max = Math.max(...events.map((e) => e.n));
    const from = seen.current;
    seen.current = max;
    if (from === null) return;
    const fresh = events.filter((e) => e.n > from).sort((a, b) => a.n - b.n);
    const added: Fx[] = [];
    for (const e of fresh) {
      if (e.type === 'draw-number' || e.type === 'draw-special') play('draw');
      else if (e.type === 'cover') { play('cover'); added.push({ key: e.n, player: e.by, slot: e.slot, kind: 'cover' }); }
      else if (e.type === 'joker') { play('joker'); added.push({ key: e.n, player: e.by, slot: e.slot, kind: 'joker' }); }
      else if (e.type === 'burned') { play('burn'); added.push({ key: e.n, player: e.target, slot: e.slot, kind: 'burned', ghost: lastCard.current[`${e.target}:${e.slot}`] }); }
      else if (e.type === 'killer') { play('killer'); added.push({ key: e.n, player: e.target, slot: e.slot, kind: 'killer', ghost: lastCard.current[`${e.target}:${e.slot}`] }); }
      else if (e.type === 'penalty') { play('penalty'); added.push({ key: e.n, player: e.by, slot: e.slot, kind: 'penalty', ghost: lastCard.current[`${e.by}:${e.slot}`], amount: e.amount }); }
      else if (e.type === 'shield') { play('shield'); added.push({ key: e.n, player: e.by, slot: e.slot, kind: 'shield' }); }
    }
    if (added.length) {
      setFx((f) => [...f, ...added]);
      setTimeout(() => setFx((f) => f.filter((x) => !added.includes(x))), 1400);
    }
  }, [events]);
  // يُحدَّث بعد قراءة المؤثرات أعلاه، ولا يمسح الخانات المفرّغة
  useEffect(() => {
    for (const p of match.players) match.boards[p].forEach((c, i) => { if (c) lastCard.current[`${p}:${i}`] = c; });
  }, [match.boards, match.players, events]);
  useEffect(() => { if (myTurn) play('turn'); }, [myTurn]);

  const targets = (owner: string) => {
    if (!picked || !myTurn || busy) return [];
    const b = match.boards[owner];
    const ok = (i: number) =>
      (picked.kind === 'joker' && owner === me && !b[i]) ||
      (picked.kind === 'burn' && owner === other && b[i]?.kind === 'number') ||
      (picked.kind === 'killer' && owner === other && b[i]?.kind === 'joker');
    return [0, 1, 2, 3, 4, 5, 6, 7, 8].filter(ok);
  };
  const pick = (slot: number) => {
    if (picked && picked.kind !== 'shield') onAction({ type: picked.kind, slot });
  };
  const noTarget = picked && picked.kind !== 'shield' && !targets(me).length && !targets(other).length && !busy;

  const status = match.pending
    ? (match.pending.defender === me ? 'قرارك: تحمي أو لا؟' : `بانتظار قرار ${name(other)}`)
    : myTurn ? 'دورك' : `دور ${name(other)}`;
  const latest = events.length ? [...events].filter((e) => e.type !== 'chat').sort((a, b) => b.n - a.n)[0] ?? null : null;

  // وصف الحدث من منظور اللاعب: «الخصم» أو «أنت» (الأفعال تتبع المتكلم)
  const who = (p: string) => (p === me ? 'أنت' : 'الخصم');
  const vb = (p: string, m: string, f: string) => (p === me ? f : m);
  const live = (e: LogEvent): string => {
    switch (e.type) {
      case 'start': return `بدأت المباراة، والبداية عند ${e.first === me ? 'أنت' : 'الخصم'}`;
      case 'draw-number': return `${who(e.by)} ${vb(e.by, 'سحب', 'سحبت')} الرقم ${e.value}`;
      case 'draw-special': return `${who(e.by)} ${vb(e.by, 'سحب', 'سحبت')} بطاقة خاصة`;
      case 'cover': return `${who(e.by)} ${vb(e.by, 'غطّى', 'غطّيت')} الرقم ${e.slot + 1}`;
      case 'joker': return `${who(e.by)} ${vb(e.by, 'وضع', 'وضعت')} JOKER على الرقم ${e.slot + 1}`;
      case 'burn-attempt': return `${who(e.by)} ${vb(e.by, 'استخدم', 'استخدمت')} BURN على الرقم ${e.slot + 1}`;
      case 'burned': return `احترق الرقم ${e.slot + 1} عند ${e.target === me ? 'أنت' : 'الخصم'}`;
      case 'killer': return `${who(e.by)} ${vb(e.by, 'استخدم', 'استخدمت')} JOKER KILLER على الرقم ${e.slot + 1}`;
      case 'shield': return `${who(e.by)} ${vb(e.by, 'استخدم', 'استخدمت')} SHIELD على الرقم ${e.slot + 1}`;
      case 'shield-declined': return `${who(e.by)} ${vb(e.by, 'رفض', 'رفضت')} الحماية`;
      case 'penalty': return `رقم مكرر! ${who(e.by)} عليه ${kwd(e.amount)}`;
      case 'timeout': return `انتهى وقت ${e.by === me ? 'دورك' : 'الخصم'}`;
      default: return describeEvent(e, name);
    }
  };
  const iconOf: Partial<Record<LogEvent['type'], 'jester' | 'fire' | 'shield'>> = { joker: 'jester', 'burn-attempt': 'fire', burned: 'fire', shield: 'shield', killer: 'jester' };
  // الخانة التي لمستها آخر حركة (تُضيء بالبرتقالي في دور الخصم)
  const hit = (() => {
    const e = latest;
    if (!e) return null;
    switch (e.type) {
      case 'cover': case 'joker': case 'shield': case 'shield-declined': case 'penalty': return { player: e.by, slot: e.type === 'shield-declined' || e.type === 'shield' || e.type === 'penalty' || e.type === 'cover' || e.type === 'joker' ? e.slot : -1 };
      case 'burn-attempt': case 'burned': case 'killer': return { player: e.target, slot: e.slot };
      default: return null;
    }
  })();
  const shieldAt = latest?.type === 'shield' ? { player: latest.by, slot: latest.slot } : null;
  const waiting = match.status === 'playing' && !myTurn && !(match.pending && match.pending.defender === me);

  const lossOf = (p: string) => `${match.stats[p].losses ? '−' : ''}${match.stats[p].losses.toLocaleString('en')} د.ك`;
  const face = (p: string) => {
    const av = avatars?.[p];
    return av !== undefined && AVATARS[av] ? <img src={AVATARS[av]} alt="" /> : <span>{[...name(p)][0]}</span>;
  };
  const board = (p: string) => {
    const tg = targets(p);
    return (
      <div className="mt-board" role="group" aria-label={`لوحة ${name(p)}`} data-player={p === me ? 'me' : 'opponent'}>
        {match.boards[p].map((card, i) => {
          const effects = fx.filter((f) => f.player === p && f.slot === i);
          const active = tg.includes(i);
          const entering = effects.some((f) => f.kind === 'cover' || f.kind === 'joker');
          return (
            <button key={i} type="button" data-slot={i + 1} disabled={!active} onClick={() => pick(i)}
              className={`mts${card ? ' covered' : ''}${card?.kind === 'joker' ? ' jk' : ''}${active ? ' target' : ''}${entering ? ' entering' : ''}${effects.some((f) => f.kind === 'shield') || (shieldAt && shieldAt.player === p && shieldAt.slot === i && !card) ? ' shielded' : ''}${!myTurn && hit && hit.player === p && hit.slot === i ? ' hit-last' : ''}`}
              aria-label={`خانة ${i + 1}${card ? (card.kind === 'joker' ? '، مغطاة بالجوكر' : '، مغطاة') : '، فارغة'}`}>
              {!card && (shieldAt && shieldAt.player === p && shieldAt.slot === i
                ? <img className="mts-shield" src="/match/ui/shield.webp" alt="" aria-hidden="true" draggable={false} />
                : <b className="mts-n">{i + 1}</b>)}
              {effects.some((f) => f.kind === 'joker') && <img className="mt-fly" src="/match/card-joker.webp" alt="" aria-hidden="true" />}
              {card?.kind === 'number' && <span className="mts-cover">صكّها</span>}
              {card?.kind === 'joker' && <CardFace card={card} />}
              {effects.map((f) => (
                <span key={f.key} className={`fx ${f.kind}`} aria-hidden="true">
                  {f.ghost && <CardFace card={f.ghost} />}
                  {f.amount !== undefined && <b>−{f.amount} د.ك</b>}
                </span>
              ))}
            </button>
          );
        })}
      </div>
    );
  };
  const hl = (text: string) => text.split(/(JOKER KILLER|JOKER|BURN|SHIELD|\d+)/).map((part, i) => (i % 2 ? <b key={i} className="hl">{part}</b> : part));
  const ticks: Record<string, string> = { timeout: '⏱️', burned: '🔥', 'burn-attempt': '🔥', shield: '🛡️', killer: '⚔️', joker: '🃏', penalty: '⚠️', cover: '✅' };
  const banner = match.pending
    ? (match.pending.defender === me ? 'قرارك: تحمي أو لا؟' : `بانتظار قرار ${name(other)}`)
    : myTurn ? 'دورك!' : 'دور الخصم...';

  return (
    <main className={`match mt${myTurn ? ' my-turn' : ''}${waiting ? ' opp-turn' : ''}`}>
      <header className="mt-top">
        <button className="mt-back" aria-label="مغادرة المباراة" onClick={() => setPanel('leave')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button className="mt-back mt-more" aria-label="القائمة" onClick={() => setPanel('menu')}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></svg>
        </button>
        <span className={`mt-clock${mleft <= 30_000 ? ' low' : ''}`} role="timer" aria-label="الوقت المتبقي للمباراة" data-testid="match-clock">{clock}</span>
        <span className="mt-who">
          <span className="mt-av" data-on={connected}>{face(other)}</span>
          {bubbles.filter((x) => x.by === other).map((x) => <span key={x.key} className="mt-bubble theirs" role="status">{x.text}</span>)}
          <span className="mt-id">
            <b>{name(other)}</b>
            <span className="mt-loss" aria-label="خسائره في المباراة">{lossOf(other)}</span>
          </span>
          <span className="mt-hand" aria-label={`بطاقات خاصة عند خصمك: ${match.handCounts[other]}`}>
            {Array.from({ length: match.handCounts[other] }, (_, i) => <i key={i} />)}
          </span>
        </span>
      </header>
      {!connected && <p className="banner" role="status">{name(other)} غير متصل. المباراة محفوظة وتكمل عند عودته.</p>}

      {board(other)}

      <section className="mt-mid">
        <button type="button" className="mt-deck" disabled={!myTurn || busy} onClick={() => onAction({ type: 'draw' })} aria-label={`اسحب ورقة، المتبقي ${match.deckCount}`} data-testid="deck">
          <span className="mt-deck-back"><b>صكّها</b></span>
          <em data-testid="deck-count" aria-label={`${match.deckCount} ورقة في الرزمة`}>{match.deckCount}</em>
        </button>
        <p className="mt-banner" role="status">{banner}</p>
        <span className={`mt-timer${left <= 5000 ? ' low' : ''}`} data-testid="turn-timer" role="timer"
          aria-label={`الوقت المتبقي ${Math.ceil(left / 1000)} ثانية`}
          style={{ ['--p' as string]: `${(left / TURN_MS) * 100}` }}>
          {waiting
            ? <span className="mt-bars" aria-hidden="true"><i /><i /><i /></span>
            : <b>0:{String(Math.ceil(left / 1000)).padStart(2, '0')}</b>}
        </span>
      </section>
      <p className="mt-tick" aria-live="polite">
        {latest ? <>{iconOf[latest.type] ? <img className="mt-tick-ic" src={`/match/ui/${iconOf[latest.type]}.webp`} alt="" /> : <span aria-hidden="true">{ticks[latest.type] ?? '•'}</span>} <span className="mt-tick-tx">{hl(live(latest))}</span></> : ''}
      </p>

      <section className="mt-me">
        {board(me)}
        <div className="mt-score">
          <span className="mt-loss" aria-label="خسائرك في المباراة">{lossOf(me)}</span>
          <b className="mt-me-name">{name(me)}</b>
          <span className="mt-cnt">{match.boards[me].filter(Boolean).length}/9</span>
        </div>
      </section>

      <p className="mt-hint" aria-live="polite">
        {picked ? (noTarget ? `ما في هدف لبطاقة ${SPECIAL[picked.kind].name} الحين.` : `${SPECIAL[picked.kind].hint}. استخدامها بدل السحب.`)
          : myTurn && hand.some((c) => c.kind !== 'shield') ? 'اسحب، أو اختر بطاقة خاصة.' : ''}
      </p>
      {bubbles.filter((x) => x.by === me).map((x) => <span key={x.key} className="mt-bubble mine" role="status">{x.text}</span>)}
      <div className="mt-cards" role="group" aria-label="بطاقاتك الخاصة" style={{ ['--n' as string]: hand.length }}>
        {hand.map((c, i) => (
          <button key={c.id} type="button" className={`held${picked?.id === c.id ? ' picked' : ''}`}
            style={{ ['--i' as string]: i - (hand.length - 1) / 2 }}
            disabled={!myTurn || busy || c.kind === 'shield'} aria-pressed={picked?.id === c.id}
            aria-label={SPECIAL[c.kind].name} data-kind={c.kind}
            onClick={() => setPicked(picked?.id === c.id ? null : c)}>
            <img src={`/match/card-${c.kind}.webp`} alt="" draggable={false} />
          </button>
        ))}
        {!hand.length && <p>بطاقاتك الخاصة تظهر هنا.</p>}
      </div>

      <footer className="mt-bar">
        <span className={`mt-wifi ${connected ? 'on' : 'off'}`} aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M2 9a15 15 0 0120 0M5.5 12.5a10 10 0 0113 0M9 16a5 5 0 016 0" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /><circle cx="12" cy="19.5" r="1.8" fill="currentColor" /></svg>
        </span>
        <span className={`mt-conn ${connected ? 'on' : 'off'}`} role="status">
          {connected ? 'Connection' : 'غير متصل'}
          <span className="mt-sig" aria-hidden="true"><i /><i /><i /><i /></span>
        </span>
        {!ai && <button type="button" className="mt-menu" aria-label="رسائل جاهزة" onClick={() => { setChatMsg(''); setPanel('chat'); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" fill="currentColor" /><circle cx="9" cy="10.5" r="1.3" fill="#0d2447" /><circle cx="12.5" cy="10.5" r="1.3" fill="#0d2447" /><circle cx="16" cy="10.5" r="1.3" fill="#0d2447" /></svg>
        </button>}
      </footer>

      {match.pending?.defender === me && (
        <Dialog title={match.pending.type === 'duplicate' ? `الرقم ${match.pending.number} مكرر` : `خصمك يبي يحرق رقمك ${match.pending.number}`}>
          <p>
            {match.pending.type === 'duplicate'
              ? `بدون حماية تُحسب عليك ${kwd(match.pending.number)} وتفقد البطاقة.`
              : 'بدون حماية تفقد البطاقة وتعود الخانة فارغة.'}
          </p>
          <div className="row">
            <button className="btn emerald" disabled={busy} onClick={() => onAction({ type: 'shield', use: true })}>استخدم الحماية</button>
            <button className="btn" disabled={busy} onClick={() => onAction({ type: 'shield', use: false })}>ارفض</button>
          </div>
        </Dialog>
      )}
      {intro && <RulesIntro onClose={() => setIntro(false)} />}
      {panel === 'rules' && <Rules onClose={() => setPanel(null)} />}
      {panel === 'chat' && (
        <Dialog title="رسائل جاهزة" onClose={() => setPanel(null)}>
          <div className="mt-sheet chat">
            {CHAT_PHRASES.map((t, i) => <button key={i} className="btn quiet" onClick={() => void say(i)}>{t}</button>)}
          </div>
          {chatMsg && <p className="note" role="alert">{chatMsg}</p>}
        </Dialog>
      )}
      {panel === 'menu' && (
        <Dialog title="القائمة" onClose={() => setPanel(null)}>
          <div className="mt-sheet">
            <button className="btn quiet" aria-pressed={settings.sound} onClick={() => updateSettings({ sound: !settings.sound })}>{settings.sound ? 'الصوت يعمل' : 'الصوت مغلق'}</button>
            <button className="btn quiet" onClick={() => setPanel('rules')}>القواعد</button>
            <button className="btn quiet" onClick={() => setPanel('log')}>الحسابات والسجل</button>
            <button className="btn danger" onClick={() => setPanel('leave')}>مغادرة المباراة</button>
          </div>
        </Dialog>
      )}
      {panel === 'log' && (
        <Dialog title="الحسابات والسجل" onClose={() => setPanel(null)}>
          <Accounts match={match} order={[me, other]} name={name} />
          <EventLog events={events} name={name} />
        </Dialog>
      )}
      {panel === 'leave' && (
        <Dialog title="تغادر المباراة؟" onClose={() => setPanel(null)}>
          <p>تنتهي المباراة للاثنين بلا فائز.</p>
          <button className="btn danger" disabled={busy} onClick={onLeave}>غادر</button>
        </Dialog>
      )}
    </main>
  );
}

/** نافذة القواعد قبل بداية الطاولة: الصورة المصمَّمة، وزر الإغلاق والبدء حقيقيان. */
function RulesIntro({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === 'Enter') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div className="ri-back" role="dialog" aria-modal="true" aria-label="قواعد اللعبة والبطاقات">
      <div className="ri">
        <div className="ri-card">
          <img src="/match/rules.webp" alt="قواعد اللعبة والبطاقات: الجوكر يغطي أي رقم، الحرق يحرق بطاقة الخصم، الدرع يحمي من التكرار والحرق، قاتل الجوكر يلغي جوكر الخصم. غطِّ أرقامك من 1 إلى 9 وتجنب التكرار." draggable={false} />
          <button className="ri-x" aria-label="إغلاق" onClick={onClose} />
        </div>
        <button className="ri-go" autoFocus onClick={onClose}>فهمت، ابدأ اللعب</button>
      </div>
    </div>
  );
}
