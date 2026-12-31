import { titleText } from '../shop';
import { useState } from 'react';
import { LEVEL_AR, MAX_PLAYERS, MIN_PLAYERS } from '../../../../supabase/functions/_shared/catbomb/constants';
import { Avatar } from '../components/Common';
import { useCountdown } from '../components/Common';
import type { CbApp } from '../useCatBomb';

export function Waiting({ app }: { app: CbApp }) {
  const v = app.view!;
  const me = v.players.find((p) => p.uid === app.uid);
  const left = useCountdown(v.startAt, app.offset);
  const [copied, setCopied] = useState(false);
  const readyCount = v.players.filter((p) => p.ready).length;
  const link = `${location.origin}${location.pathname}?cb=${v.code}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* غير متاح */ }
  };
  const alone = v.players.length < MIN_PLAYERS;
  return (
    <main className="cb-wait" data-testid="cb-wait">
      <h1>غرفة الانتظار</h1>
      {v.solo
        ? <p className="cb-note" data-testid="cb-solo-info" role="status">مباراة ضد البوت · مستوى البوت: {LEVEL_AR[v.players.find((p) => p.bot)!.bot!]} (من خبرتك)</p>
        : <>
          <button className="cb-roomcode" data-testid="cb-room-code" onClick={copy} aria-label={`رمز الغرفة ${v.code}، اضغط لنسخ رابط الدعوة`}>{v.code}</button>
          <p className="cb-note" role="status">{copied ? 'نُسخ رابط الدعوة' : 'اضغط على الرمز لنسخ رابط الدعوة وأرسله لأصحابك'}</p>
        </>}

      <ul className="cb-seats" aria-label="اللاعبون">
        {v.players.map((p) => (
          <li key={p.uid} data-testid={`seat-${p.name}`}>
            <Avatar index={p.avatar} name={p.name} pic={p.cos?.pic} frame={p.cos?.frame} />
            <span className="who">{p.name}{p.uid === app.uid ? ' (أنت)' : ''}{p.cos?.title && <small className="cb-ttl">{titleText(p.cos.title)}</small>}{p.bot ? ` · ${LEVEL_AR[p.bot]}` : p.uid === v.hostUid ? ' · المضيف' : ''}</span>
            <span className={`state ${p.ready ? 'ok' : ''}`}>{p.ready ? 'جاهز' : 'ينتظر'}</span>
          </li>
        ))}
        {Array.from({ length: MAX_PLAYERS - v.players.length }, (_, i) => <li key={`e${i}`} className="empty"><span>مقعد فاضي</span></li>)}
      </ul>

      {left !== null
        ? <p className="cb-count" data-testid="cb-countdown" role="status">تبدأ المباراة بعد {Math.ceil(left / 1000)}</p>
        : <p className="cb-note" role="status">{alone ? `تحتاج لاعباً آخر على الأقل (${MIN_PLAYERS}–${MAX_PLAYERS}).` : `${readyCount} من ${v.players.length} جاهزون. تبدأ المباراة 3 ثوانٍ بعد جاهزية الجميع.`}</p>}

      <div className="cb-row">
        <button className={`cb-btn ${me?.ready ? '' : 'gold'}`} data-testid="cb-ready" disabled={app.busy || alone || left !== null} onClick={() => void app.ready_(!me?.ready)}>
          {me?.ready ? 'تراجع عن الجاهزية' : 'أنا جاهز'}
        </button>
        <button className="cb-btn quiet" data-testid="cb-leave" disabled={app.busy} onClick={() => void app.leave()}>غادر الغرفة</button>
      </div>
    </main>
  );
}
