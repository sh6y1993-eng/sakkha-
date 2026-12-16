import { useEffect, useState } from 'react';
import type { Room } from '../model';
import { AVATARS } from './Login';

const COUNTDOWN_S = 3;
const ar = (n: number) => n.toLocaleString('ar-EG');

/**
 * غرفة الانتظار. القواعد المطبّقة (قرار صاحب اللعبة، تفاصيلها مفترضة وسيُراجعها):
 * كل لاعب يضغط «جاهز»؛ إذا جهز الاثنان يبدأ عدّ تنازلي 3 ثوانٍ ثم تبدأ المباراة تلقائياً،
 * وإلغاء الجاهزية يوقف العدّ. الرهان مبلغ داخل اللعبة يختاره صاحب الغرفة ويُعرض فقط (لا رصيد يُخصم بعد).
 */
export function Lobby({ room, me, connected, busy, onReady, onAutoStart, onLeave }: {
  room: Room; me: string; connected: boolean; busy: boolean;
  onReady: (ready: boolean) => void; onAutoStart: () => void; onLeave: () => void;
}) {
  const [copied, setCopied] = useState('');
  const [left, setLeft] = useState<number | null>(null);
  const link = `${location.origin}${location.pathname}?room=${room.code}`;
  const host = room.hostUid === me;
  const ready = room.ready ?? [];
  // يظهر ضغطك فوراً بدل انتظار وصول التحديث من الخادم، ويُصحَّح تلقائياً إذا اختلف
  const [opt, setOpt] = useState<boolean | null>(null);
  const iAmReady = opt ?? ready.includes(me);
  useEffect(() => { if (opt !== null && ready.includes(me) === opt) setOpt(null); }, [room.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (opt === null) return; const id = setTimeout(() => setOpt(null), 4000); return () => clearTimeout(id); }, [opt]);

  // العدّ التنازلي يبدأ من لحظة رؤية موعد البدء، فلا يتأثر بفرق ساعة الجهاز عن الخادم
  useEffect(() => {
    if (!room.startAt) { setLeft(null); return; }
    const end = Date.now() + COUNTDOWN_S * 1000;
    let lastCall = 0;
    const tick = () => {
      const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft(s);
      if (s === 0 && Date.now() - lastCall > 1000) { lastCall = Date.now(); onAutoStart(); }
    };
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [room.startAt]); // eslint-disable-line react-hooks/exhaustive-deps

  async function copy(text: string, what: string) {
    try { await navigator.clipboard.writeText(text); setCopied(`تم نسخ ${what}`); }
    catch { setCopied('تعذّر النسخ، انسخه يدوياً'); }
  }

  const player = (uid: string | null, tone: 'blue' | 'red') => {
    if (!uid) return (
      <div className="lb-card empty" aria-label="بانتظار اللاعب الثاني">
        <div className="lb-ring"><span className="lb-dots">···</span></div>
        <b>بانتظار لاعب</b>
        <small>شارك الكود</small>
      </div>
    );
    const mine = uid === me;
    const av = room.avatars?.[uid];
    const isReady = uid === me ? iAmReady : ready.includes(uid);
    const online = mine || connected;
    return (
      <div className={`lb-card ${tone}`}>
        <div className="lb-ring">
          <div className="lb-face">
            {av !== undefined && AVATARS[av] ? <img src={AVATARS[av]} alt="" /> : <span className="lb-init">{[...room.names[uid]][0]}</span>}
          </div>
          {isReady && <i className="lb-ok" aria-hidden="true">✓</i>}
        </div>
        <b>{room.names[uid]}{mine && <em> (أنت)</em>}</b>
        <small className={isReady ? 'ok' : 'off'}>{!online ? 'غير متصل' : isReady ? '✓ جاهز' : 'لم يجهز بعد'}</small>
      </div>
    );
  };

  return (
    <main className="lb">
      <header className="lb-head">
        <h1>غرفة الانتظار - رقم <span dir="ltr">{room.code}</span></h1>
        <button className="lb-back" aria-label="مغادرة الغرفة" onClick={onLeave}>
          <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
        </button>
      </header>

      <div className="lb-vs">
        {player(room.hostUid, 'red')}
        <img src="/lobby/swap.webp" alt="" width="140" height="161" />
        {player(room.guestUid, 'blue')}
      </div>

      {room.stake ? (
        <div className="lb-stake">
          <img src="/lobby/coin.webp" alt="" width="36" height="37" />
          <b dir="ltr">{room.stake.toLocaleString('en')}</b>
          <span>الرهان:</span>
        </div>
      ) : null}

      {left !== null ? (
        <div className="lb-count" role="status" aria-live="polite">
          <p>تبدأ المباراة خلال {ar(left)}ث</p>
          <strong>{left}ث</strong>
        </div>
      ) : (
        <p role="status" className="lb-status">
          {room.blocked ? `رصيد ${room.names[room.blocked]} لا يكفي للرهان، لم تبدأ المباراة.` : !room.guestUid ? 'بانتظار اللاعب الثاني…'
            : iAmReady ? 'بانتظار جاهزية الخصم…' : 'اضغط «جاهز» أول ما تكون مستعد'}
        </p>
      )}

      {room.guestUid && (
        <button className={iAmReady ? 'lb-btn lb-unready' : 'lb-start'} disabled={busy} onClick={() => { setOpt(!iAmReady); onReady(!iAmReady); }}>
          {iAmReady ? 'إلغاء الجاهزية' : 'جاهز'}
        </button>
      )}

      {!room.guestUid && host && (
        <section className="lb-invite">
          <p>كود الغرفة</p>
          <button className="room-code" dir="ltr" onClick={() => copy(room.code, 'الكود')} aria-label={`انسخ الكود ${room.code}`}>{room.code}</button>
          <div className="lb-row">
            <button className="lb-btn" onClick={() => copy(link, 'الرابط')}>نسخ رابط الدعوة</button>
            {'share' in navigator && (
              <button className="lb-btn" onClick={() => void navigator.share({ title: 'صَكّها', text: 'تعال صكّني إن قدرت!', url: link }).catch(() => {})}>مشاركة</button>
            )}
          </div>
          <p className="note" aria-live="polite">{copied}</p>
        </section>
      )}
      <button className="lb-leave" onClick={onLeave}>مغادرة الغرفة</button>
    </main>
  );
}
