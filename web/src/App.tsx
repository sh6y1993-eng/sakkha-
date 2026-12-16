import { useEffect, useState } from 'react';
import { backend } from '@backend';
import { SaduDefs } from './components/Sadu';
import { Splash } from './components/Splash';
import { useDoc, useList, useOnline, usePresence } from './hooks';
import type { LogEvent, PublicMatch, Room, SpecialCard } from './model';
import { getSettings, useSettings } from './settings';
import { End } from './screens/End';
import { Home } from './screens/Home';
import { Lobby } from './screens/Lobby';
import { Match } from './screens/Match';
import type { Action } from '../../supabase/functions/_shared/engine/types';
import { AI_UID } from '../../supabase/functions/_shared/engine/ai';

const ROOM_KEY = 'sakkha.room';
const store = {
  get: () => { try { return localStorage.getItem(ROOM_KEY); } catch { return null; } },
  set: (v: string | null) => {
    try { if (v) localStorage.setItem(ROOM_KEY, v); else localStorage.removeItem(ROOM_KEY); } catch { /* غير متاح */ }
  },
};

const invited = (new URLSearchParams(location.search).get('room') ?? '').toUpperCase().slice(0, 6);

function message(e: unknown) {
  const err = e as { code?: string; message?: string };
  // رسائل الخادم عربية وجاهزة للعرض، وما عداها أعطال اتصال
  return err.message && /[؀-ۿ]/.test(err.message) ? err.message : 'تعذّر الاتصال بالخادم. تأكد من الإنترنت وحاول مرة أخرى.';
}

export function App() {
  const { calm } = useSettings();
  const [uid, setUid] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(() => (invited && invited !== store.get() ? null : store.get()));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState(invited);
  const online = useOnline();

  useEffect(() => {
    backend?.signIn().then(setUid, (e) => setError(message(e)));
  }, []);
  useEffect(() => { document.documentElement.classList.toggle('calm', calm); }, [calm]);
  useEffect(() => { if (!error) return; const t = setTimeout(() => setError(''), 5000); return () => clearTimeout(t); }, [error]);

  const roomSnap = useDoc<Room>(uid && code ? `rooms/${code}` : null);
  const room = roomSnap.data;
  const matchId = room?.matchId ?? null;
  const match = useDoc<PublicMatch>(matchId ? `matches/${matchId}` : null).data;
  const handDoc = useDoc<{ cards: SpecialCard[] }>(matchId && uid ? `matches/${matchId}/hands/${uid}` : null).data;
  const events = useList<LogEvent>(matchId ? `matchEvents/${matchId}/events` : null);
  const statsDoc = useDoc<{ xp?: number }>(uid && room?.ai ? `playerStats/${uid}` : null).data;
  const other = room && uid ? room.playerUids.find((p) => p !== uid) ?? null : null;
  const presence = usePresence(room && room.status !== 'closed' && !room.ai ? code : null, uid ?? '', other);
  const ai = !!room?.ai;
  const connected = ai ? true : presence; // الخصم الآلي يعمل من الخادم ولا يحتاج نبضة اتصال

  // دور الخصم الآلي: بعد مهلة التفكير نطلب من الخادم حركته (الخادم هو من يقرر الحركة ويفرض الموعد)
  const aiDue = !!match && match.status === 'playing' && (match.pending ? match.pending.defender === AI_UID : match.turn === AI_UID);
  const aiVersion = match?.version;
  useEffect(() => {
    if (!ai || !matchId || !aiDue || aiVersion === undefined) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    let tries = 0;
    const move = () => {
      backend!.call('aiMove', { matchId, version: aiVersion }).catch(() => {
        if (!stop && ++tries < 12) timer = setTimeout(move, 700); // «الخصم الآلي يفكّر» أو تعثّر الشبكة: نعيد
      });
    };
    timer = setTimeout(move, 1300);
    return () => { stop = true; clearTimeout(timer); };
  }, [ai, matchId, aiDue, aiVersion]);

  function leaveLocal() {
    store.set(null);
    setCode(null);
    setInvite('');
    history.replaceState(null, '', location.pathname);
  }

  // غرفة محفوظة لم تعد متاحة
  useEffect(() => {
    // أثناء المغادرة قد يُرفض المستمع قبل وصول رد الخادم
    if (!code || busy) return;
    const gone = (roomSnap.loaded && !roomSnap.fromCache && (!room || (uid && !room.playerUids.includes(uid))))
      || roomSnap.error || (room?.status === 'closed' && !room.matchId);
    if (gone) { setError('الغرفة أُغلقت.'); leaveLocal(); }
  }, [code, roomSnap.loaded, roomSnap.fromCache, roomSnap.error, room, uid, busy]);

  async function run<T>(name: string, data: object): Promise<T | null> {
    setBusy(true);
    setError('');
    try { return await backend!.call<T>(name, data); }
    catch (e) { setError(message(e)); return null; }
    finally { setBusy(false); }
  }

  async function enter(fn: 'quickMatch' | 'createRoom' | 'joinRoom' | 'startAiMatch', data: object, opts: { invite?: string; dismiss?: boolean } = {}) {
    const res = await run<{ code: string }>(fn, { ...data, avatar: getSettings().avatar });
    if (res) {
      // الدعوة تُرسل بعد إنشاء الغرفة فعلاً، وتُحذف دعوتك بعد قبولها
      if (opts.invite) await backend!.call('inviteFriend', { friend: opts.invite, code: res.code }).catch((e) => setError(message(e)));
      if (opts.dismiss) await backend!.call('dismissInvite', {}).catch(() => {});
      store.set(res.code);
      setCode(res.code);
      if (fn !== 'startAiMatch') history.replaceState(null, '', `?room=${res.code}`); // غرفة التدريب لا تُشارك
    }
  }

  async function leave() {
    if (code && !(await run('leaveRoom', { code }))) return;
    leaveLocal();
  }

  function act(action: Action) {
    if (matchId && match) void run('playAction', { matchId, action, version: match.version });
  }

  let screen;
  if (!backend) {
    screen = (
      <main className="lobby">
        <h1>Supabase غير مهيأ</h1>
        <p>انسخ web/.env.example إلى web/.env.local، وضع رابط مشروعك ومفتاحه العام، ثم أعد التشغيل. الخطوات في ملف README.</p>
      </main>
    );
  } else if (!uid) {
    screen = <main className="lobby"><p role="status">جاري الاتصال…</p></main>;
  } else if (!code) {
    screen = <Home uid={uid} invite={invite} busy={busy} onEnter={enter} />;
  } else if (!room || (matchId && (!match || !events))) {
    screen = <main className="lobby"><p role="status">جاري تحميل الطاولة…</p><button className="btn quiet" onClick={leaveLocal}>الرئيسية</button></main>;
  } else if (!matchId) {
    screen = <Lobby room={room} me={uid} connected={connected} busy={busy} onReady={(ready) => void run('setReady', { code, ready })} onAutoStart={() => void backend!.call('startMatch', { code }).catch(() => {})} onLeave={leave} />;
  } else if (match!.status === 'finished') {
    screen = <End match={match!} room={room} events={events!} xp={statsDoc?.xp} me={uid} busy={busy} onRematch={() => void run('rematch', { code })} onLeave={leave} />;
  } else {
    screen = <Match key={matchId} ai={ai} match={match!} events={events!} hand={handDoc?.cards ?? []} me={uid} avatars={room?.avatars}
      connected={connected} busy={busy || !online} onAction={act} onLeave={leave}
      onEnd={() => void backend!.call('endMatch', { matchId }).catch(() => {})}
      onTimeout={(version) => void backend!.call('timeoutTurn', { matchId, version }).catch(() => {})}
      onChat={(phrase) => backend!.call('sendChat', { matchId, phrase })} />;
  }

  return (
    <>
      <SaduDefs />
      <Splash ready={!backend || uid !== null || error !== ''} />
      {!online && <p className="banner top" role="alert">انقطع الإنترنت. نرجّعك للطاولة أول ما يرجع.</p>}
      {screen}
      {error && <p className="toast" role="alert">{error}</p>}
    </>
  );
}
