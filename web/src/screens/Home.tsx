import { useEffect, useState } from 'react';
import { backend } from '@backend';
import { useDoc } from '../hooks';
import { useSettings } from '../settings';
import { levelProgress } from '../../../supabase/functions/_shared/engine/table';
import { TITLES, kuwaitDay, CHALLENGE_TARGET, type Stats } from '../titles';
import { Login, AVATARS } from './Login';
import { Challenge, Friends, Sheet, PrivateRoom, Rewards, Store, type Invite } from './HomePanels';
import { Modes } from './Modes';
import { CreateRoom } from './CreateRoom';
import { JoinRoom } from './JoinRoom';
import { Rules } from './Rules';
import { Tutorial, tutorialSeen } from './Tutorial';
import { SettingsDialog } from './SettingsDialog';

type Panel = 'rules' | 'settings' | 'tutorial' | 'room' | 'challenge' | 'rewards' | 'store' | 'friends' | 'modes' | 'one' | 'create' | 'join' | null;

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);
const NAV: { id: Panel | 'home'; label: string; d: string; img?: string }[] = [
  { id: 'settings', label: 'الإعدادات', d: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2 1-2 3-2-.6a7 7 0 01-1.6 1L15 19h-4l-.4-2.6a7 7 0 01-1.6-1L7 16l-2-3 2-1a7 7 0 010-2L5 9l2-3 2 .6a7 7 0 011.6-1L11 3h4l.4 2.6a7 7 0 011.6 1L19 6l2 3-2 1a7 7 0 010 2z' },
  { id: 'friends', label: 'الأصدقاء', d: 'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c.5-3.5 3-5.5 6.5-5.5s6 2 6.5 5.5M17 11a3 3 0 100-6M18 14.7c2 .5 3.2 2.3 3.5 5.3' },
  { id: 'home', label: 'الرئيسية', d: '', img: '/home/nav-home.png' },
  { id: 'rules', label: 'البطاقات', d: '', img: '/home/nav-cards.png' },
  { id: 'store', label: 'المتجر', d: 'M4 8h16l-1.500 12h-13zM8 8V6a4 4 0 018 0v2' },
];

export function Home({ uid, invite, busy, onEnter }: {
  uid: string; invite: string; busy: boolean;
  onEnter: (fn: 'quickMatch' | 'createRoom' | 'joinRoom' | 'startAiMatch', data: object, opts?: { invite?: string; dismiss?: boolean }) => void;
}) {
  const { name, avatar, title } = useSettings();
  const [loggedIn, setLoggedIn] = useState(() => name.trim() !== '');
  const [panel, setPanel] = useState<Panel>(() => (invite ? 'room' : tutorialSeen() || !name.trim() ? null : 'tutorial'));
  const stats: Stats | undefined = useDoc<Stats>(loggedIn ? `playerStats/${uid}` : null).data;
  const balance = (stats as { balance?: number } | undefined)?.balance ?? 10_000; // رصيد داخل اللعبة، يبدأ بـ 10,000
  const received = useDoc<Invite>(loggedIn ? `invites/${uid}` : null).data;

  // ملف اللاعب (كود الصداقة + الاسم الظاهر للأصدقاء) يُنشأ فعلاً على الخادم
  useEffect(() => {
    const clean = name.trim();
    if (!loggedIn || !clean || !backend) return;
    const t = setTimeout(() => void backend!.call('ensureProfile', { name: clean }).catch(() => {}), 600);
    return () => clearTimeout(t);
  }, [loggedIn, name]);

  if (!loggedIn) {
    return <Login onDone={() => { setLoggedIn(true); if (!tutorialSeen()) setPanel('tutorial'); }} />;
  }

  const clean = name.trim();
  const days = stats?.challengeDays ?? 0;
  const today = Math.min(stats?.daily?.[kuwaitDay()] ?? 0, CHALLENGE_TARGET);
  const next = TITLES.find((t) => t.need > days);
  const left = next ? next.need - days : 0;
  const prev = [...TITLES].reverse().find((t) => t.need <= days)!;
  const xp = (stats as { xp?: number } | undefined)?.xp ?? 0;
  const lp = levelProgress(xp);
  const xpPct = (lp.into / lp.need) * 100;
  const close = () => setPanel(null);
  // اللعب يحتاج اسماً: إن مُسح الاسم من الإعدادات نعيدك إليها
  const enter: typeof onEnter = (fn, data, opts) => { if (!clean) { setPanel('settings'); return; } onEnter(fn, data, opts); };
  const go = (fn: 'quickMatch' | 'createRoom') => enter(fn, { name: clean });
  const selected = TITLES[title] && days >= TITLES[title].need ? TITLES[title].name : TITLES[0].name;

  return (
    <main className="home2">
      <div className="home-stage">
        <header className="hs-top">
          <img className="bar-art" src="/home/topbar.png" alt="" />
          <button className="tb-av" aria-label="الإعدادات" onClick={() => setPanel('settings')}>
            <img src={AVATARS[avatar] ?? AVATARS[0]} alt="" />
          </button>
          <span className="tb-name">{clean}</span>
          <b className="tb-lv" aria-label={`المستوى ${lp.level}`}>{lp.level}</b>
          <div className="tb-level" role="progressbar" aria-valuemin={0} aria-valuemax={lp.need} aria-valuenow={lp.into}
            aria-label={`المستوى ${lp.level}: ${lp.into} من ${lp.need} XP`}><i style={{ width: `${xpPct}%` }} /><img src="/home/coin.png" alt="" /></div>
          <span className="tb-title">{selected}</span>
          <b className="tb-wins" aria-label="رصيدك">{balance.toLocaleString('en')}</b>
          <b className="tb-games">{stats?.wins ?? 0}<small>فوز</small></b>
        </header>

        <button className="hs-inv" aria-label={received ? `دعوة من ${received.fromName}` : 'الأصدقاء'} onClick={() => setPanel('friends')}>
          <img src="/home/invites.png" alt="" />
          <em className={received ? '' : 'zero'}>{received ? 1 : 0}</em>
          <span>الدعوات</span>
        </button>
        <button className="hs-cal" onClick={() => setPanel('challenge')}><img src="/home/calendar.png" alt="" /><span>تحدي اليوم</span></button>
        <button className="hs-gift" onClick={() => setPanel('rewards')}><img src="/home/gift.png" alt="" /><span>الجوائز</span></button>

        <button className="hs-chest" aria-label="التحدي اليومي" onClick={() => setPanel('challenge')}>
          <img src="/home/chest.png" alt="" />
          <span dir="ltr">{today} / {CHALLENGE_TARGET}</span>
        </button>

        {invite
          ? <button className="hs-play" disabled={busy} onClick={() => enter('joinRoom', { name: clean, code: invite })}><b>ادخل الغرفة!</b><small>{invite}</small></button>
          : <button className="hs-play" disabled={busy} onClick={() => (clean ? setPanel('modes') : setPanel('settings'))}><b>العب الآن!</b><small lang="en" dir="ltr">PLAY NOW!</small></button>}

        <button className="hs-tile cards" disabled={busy} onClick={() => setPanel('room')}><img src="/home/cards.png" alt="" /><b>غرفة خاصة</b></button>
        <button className="hs-tile daily" onClick={() => setPanel('challenge')}><img src="/home/trophy.png" alt="" /><b>تحدي اليوم</b></button>

        <button className="hs-banner" onClick={() => setPanel('rewards')}>
          <span><b>جوائز التحدي</b><small>{next ? `باقي ${left === 1 ? 'يوم إنجاز واحد' : `${left} أيام إنجاز`} للقب «${next.name}»` : 'فتحت كل الألقاب'}</small></span>
          <img src="/home/banner-gift.png" alt="" />
        </button>

        <nav className="hs-nav" aria-label="التنقل">
          {NAV.map((n) => (
            <button key={n.label} className={n.id === 'home' ? 'on' : ''} aria-current={n.id === 'home' ? 'page' : undefined}
              onClick={() => n.id !== 'home' && setPanel(n.id as Panel)}>
              {n.img ? <img src={n.img} alt="" /> : <Icon d={n.d} />}<span>{n.label}</span>
            </button>
          ))}
        </nav>
      </div>

      {panel === 'tutorial' && <Tutorial onClose={close} />}
      {panel === 'rules' && <Rules onClose={close} />}
      {panel === 'settings' && <SettingsDialog uid={uid} onClose={close} />}
      {panel === 'room' && <PrivateRoom code0={invite} name={clean} busy={busy} onEnter={enter} onClose={close} />}
      {panel === 'challenge' && <Challenge stats={stats} onClose={close} />}
      {panel === 'rewards' && <Rewards days={days} onClose={close} goStore={() => setPanel('store')} />}
      {panel === 'store' && <Store days={days} onClose={close} />}
      {panel === 'modes' && <Modes busy={busy} onQuick={() => setPanel('one')} onFriends={() => setPanel('create')} onClose={close} />}
      {panel === 'one' && (
        <Sheet title="1 ضد 1" onClose={() => setPanel('modes')}>
          <p className="lead">اختر خصمك:</p>
          <button className="btn gold" disabled={busy} onClick={() => go('quickMatch')}>ضد لاعب (سريع)</button>
          <button className="btn" disabled={busy} onClick={() => enter('startAiMatch', { name: clean })}>ضد الذكاء الاصطناعي</button>
          <p className="note">ضد الذكاء الاصطناعي: بدون رهان، ويرفع مستواك بنقاط XP.</p>
        </Sheet>
      )}
      {panel === 'create' && <CreateRoom balance={balance} name={clean} busy={busy} onCreate={(stake) => enter('createRoom', { name: clean, stake })} onJoin={() => setPanel('join')} onFriends={() => setPanel('friends')} onClose={() => setPanel('modes')} />}
      {panel === 'join' && <JoinRoom busy={busy} onJoin={(code) => enter('joinRoom', { name: clean, code })} onClose={() => setPanel('create')} />}
      {panel === 'friends' && <Friends uid={uid} name={clean} busy={busy} onEnter={enter} onClose={close} />}
    </main>
  );
}
