import { useMemo } from 'react';
import { Accounts, EventLog } from '../components/Panels';
import { SaduBand } from '../components/Sadu';
import { AI_TIER_NAMES, levelOf, levelProgress, xpAward } from '../../../supabase/functions/_shared/engine/table';
import { cardName, type LogEvent, type PublicMatch, type Room } from '../model';

export function End({ match, room, events, xp, me, busy, onRematch, onLeave }: {
  match: PublicMatch; room: Room; events: LogEvent[]; xp?: number; me: string; busy: boolean; onRematch: () => void; onLeave: () => void;
}) {
  const result = match.result!;
  const other = match.players.find((p) => p !== me)!;
  const name = (p: string) => match.names[p];
  const title = result.reason === 'abandoned' ? 'انتهت المباراة'
    : result.winner === null ? 'تعادل' : result.winner === me ? 'صكّيتها!' : 'انصكّيت!';
  const why = result.reason === 'abandoned' ? 'غادر أحد اللاعبين، ولا فائز.'
    : result.reason === 'time-up' ? (result.winner === null ? 'انتهت مدة المباراة (5 دقائق) والخسارة متساوية.' : `انتهت مدة المباراة (5 دقائق). ${name(result.winner)} فاز بأقل خسارة.`)
    : result.winner === null ? `الرزمة خلصت والخسارة متساوية.`
      : `${name(result.winner)} فاز ${result.reason === 'full-board' ? 'بتغطية الخانات التسع' : 'بعدد خانات أكثر بعد نفاد الرزمة'}.`;
  const confetti = useMemo(() => Array.from({ length: 60 }, (_, i) => ({
    left: (i * 37) % 100, delay: (i % 12) * 0.12, color: ['#E0B04A', '#11805E', '#FBF8EF'][i % 3],
  })), []);
  const voted = !room.ai && room.rematch.includes(me);
  // التدريب ضد الذكاء الاصطناعي: XP هذه المباراة والمستوى (نفس معادلة الخادم، والرصيد المحفوظ يأتي من الخادم)
  const award = room.ai && result.reason !== 'abandoned' && xp !== undefined
    ? xpAward(result.winner === null ? 'draw' : result.winner === me ? 'win' : 'loss', room.ai.tier) : 0;
  const lp = levelProgress(xp ?? 0);
  const leveledUp = award > 0 && levelOf((xp ?? 0) - award) < lp.level;
  const used = match.discard.filter((c) => c.kind !== 'number');

  return (
    <main className="finale">
      {result.winner === me && (
        <div className="confetti" aria-hidden="true">
          {confetti.map((c, i) => <i key={i} style={{ insetInlineStart: `${c.left}%`, animationDelay: `${c.delay}s`, background: c.color }} />)}
        </div>
      )}
      <h1>{title}</h1>
      <p>{why}</p>
      <div className="score">
        {[me, other].map((p) => (
          <div key={p} className={result.winner === p ? 'won' : ''}>
            <b>{result.covered[p]}</b>
            <span>{name(p)}</span>
          </div>
        ))}
      </div>
      {award > 0 && (
        <div className="xp-card" role="status">
          <b>+{award} XP</b>
          <span>تدريب ضد الذكاء الاصطناعي ({AI_TIER_NAMES[room.ai!.tier]})</span>
          <div className="xp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={lp.need} aria-valuenow={lp.into}
            aria-label={`المستوى ${lp.level}: ${lp.into} من ${lp.need} XP`}><i style={{ width: `${(lp.into / lp.need) * 100}%` }} /></div>
          <small>المستوى {lp.level} · {lp.into} / {lp.need} XP</small>
          {leveledUp && <strong>ارتفع مستواك إلى {lp.level}!</strong>}
        </div>
      )}
      {room.stake ? (
        <p className="note" role="status">
          {result.reason === 'abandoned' ? `الرهان ${room.stake.toLocaleString('en')}: يخسره من غادر، ويأخذه خصمه.`
            : result.winner === null ? `تعادل: رجع لك رهانك ${room.stake.toLocaleString('en')}.`
              : result.winner === me ? `ربحت ${room.stake.toLocaleString('en')} من رصيد خصمك.` : `خسرت رهانك ${room.stake.toLocaleString('en')}.`}
        </p>
      ) : null}
      <SaduBand />
      <Accounts match={match} order={[me, other]} name={name} />
      <h2>البطاقات الخاصة المستخدمة</h2>
      <p>{used.length ? used.map(cardName).join('، ') : 'لم تُستخدم أي بطاقة خاصة.'}</p>
      <div className="row">
        {result.reason !== 'abandoned' && room.status !== 'closed' && (
          <button className="btn gold" disabled={voted || busy} onClick={onRematch}>
            {voted ? 'بانتظار خصمك…' : room.rematch.length ? 'خصمك يبي إعادة، وافق' : 'إعادة اللعب'}
          </button>
        )}
        <button className="btn" onClick={onLeave}>الرئيسية</button>
      </div>
      {room.status === 'closed' && result.reason !== 'abandoned' && <p className="note">غادر خصمك الغرفة.</p>}
      <h2>سجل المباراة</h2>
      <EventLog events={events} name={name} />
    </main>
  );
}
