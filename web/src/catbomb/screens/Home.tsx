import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  CONSECUTIVE_TIMEOUTS_TO_WITHDRAW, HAND_SIZE, MAX_PLAYERS, MIN_PLAYERS, NOPE_WINDOW_MS, REINSERT_MS, TURN_MS, XP_COMPLETED, XP_WIN,
  BOT_HARD_FROM_XP, BOT_MEDIUM_FROM_XP, BOT_XP_DAILY_CAP, BOT_XP_WIN, BOT_XP_COMPLETED, LEVEL_AR,
} from '../../../../supabase/functions/_shared/catbomb/constants';
import { Avatar, Dialog, avatarColor } from '../components/Common';
import { CardFace } from '../components/CardFace';
import { PawIcon } from '../components/HomeArt';
import { Store } from './Store';
import navStore from '../assets/home/nav-store.webp';
import avatar from '../assets/home/avatar.webp';
import bomb from '../assets/home/bomb.webp';
import cat from '../assets/home/cat.webp';
import coin from '../assets/home/coin.webp';
import crate from '../assets/home/crate.webp';
import create from '../assets/home/create.webp';
import join from '../assets/home/join.webp';
import logo from '../assets/home/logo.webp';
import navCards from '../assets/home/nav-cards.webp';
import navFriends from '../assets/home/nav-friends.webp';
import navSettings from '../assets/home/nav-settings.webp';
import play from '../assets/home/play.webp';
import rules from '../assets/home/rules.webp';
const img = { avatar, bomb, cat, coin, crate, create, join, logo, navCards, navFriends, navSettings, navStore, play, rules };
const LEVEL_NO = { easy: 1, medium: 2, hard: 3 } as const;
import { updateSettings, useSettings } from '../../settings';
import type { CardType } from '../../../../supabase/functions/_shared/catbomb/types';
import { loadProfile, saveProfile } from '../useCatBomb';
import { cardName } from '../logic';
import type { CbApp } from '../useCatBomb';

const invited = (new URLSearchParams(location.search).get('cb') ?? '').toUpperCase().slice(0, 5);
const sec = (ms: number) => `${ms / 1000} ثانية`;

export function Rules({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="قواعد فجّرها" onClose={onClose}>
      <ul className="cb-rules">
        <li>من {MIN_PLAYERS} إلى {MAX_PLAYERS} لاعبين. كل لاعب يبدأ بـ{HAND_SIZE} بطاقات وكرت تفكيك واحد.</li>
        <li>في رزمة السحب قنابل عددها أقل من عدد اللاعبين الأحياء بواحد. آخر لاعب يبقى حياً يفوز.</li>
        <li>في دورك العب ما تشاء من بطاقات الفعل، ثم <b>اسحب</b> بطاقة لتنهي دورك.</li>
        <li>سحبت قنبلة وعندك كرت تفكيك؟ تفكّها، ثم تعيدها سراً للرزمة في المكان الذي تختاره خلال {sec(REINSERT_MS)}. بلا تفكيك تخرج من اللعب.</li>
        <li><b>عدّيها ودبّلها</b>: تنهي دورك بلا سحب، ويلعب اللاعب التالي دورين. <b>فوّتها</b>: تنهي دورك بلا سحب. <b>خلّطها</b>: تخلط الرزمة. <b>لمحة</b>: تشوف أعلى ثلاث بطاقات سراً.</li>
        <li><b>اهدا على نفسك</b>: تلغي بطاقة لعبها غيرك. يمكن الرد على الرد، وتُحسم النتيجة بعد {sec(NOPE_WINDOW_MS)} من آخر بطاقة. الرد بعدد فردي يُلغي الفعل.</li>
        <li>زوج من القطة نفسها: تسرق بطاقة عشوائية من لاعب تختاره.</li>
        <li>مهلة الدور {sec(TURN_MS)}. إن انتهت تُسحب لك بطاقة تلقائياً، وبعد {CONSECUTIVE_TIMEOUTS_TO_WITHDRAW} مهلات متتالية تنسحب.</li>
        <li>الخبرة: الفائز {XP_WIN}، ومن أكمل المباراة دون انسحاب {XP_COMPLETED}، والمنسحب 0.</li>
        <li>ضد البوت: الصعوبة من مجموع خبرتك (سهل أقل من {BOT_MEDIUM_FROM_XP}، متوسط حتى {BOT_HARD_FROM_XP - 1}، صعب من {BOT_HARD_FROM_XP}). البوت يلعب بقواعدنا نفسها ولا يرى أوراقك. الخبرة ضده: الفائز {BOT_XP_WIN}، ومن أكمل {BOT_XP_COMPLETED}، وبحد أقصى {BOT_XP_DAILY_CAP} كل 24 ساعة.</li>
      </ul>
      <div className="cb-fan" aria-hidden="true">
        {(['cat_dalla', 'cat_ghutra', 'cat_pearl', 'cat_ship'] as const).map((c) => <CardFace key={c} type={c} small />)}
      </div>
      <div className="cb-row"><button className="cb-btn gold" onClick={onClose}>فهمت</button></div>
    </Dialog>
  );
}

type Panel = 'rules' | 'cards' | 'settings' | 'invite' | 'profile' | 'store' | null;

/** مستوى البوت وتقدّمك نحو المستوى التالي، من خبرة فجّرها وحدها (القواعد المعتمدة). */
function levelOf(xp: number) {
  if (xp >= BOT_HARD_FROM_XP) return { key: 'hard' as const, pct: 100, next: null };
  if (xp >= BOT_MEDIUM_FROM_XP) return { key: 'medium' as const, pct: ((xp - BOT_MEDIUM_FROM_XP) / (BOT_HARD_FROM_XP - BOT_MEDIUM_FROM_XP)) * 100, next: BOT_HARD_FROM_XP };
  return { key: 'easy' as const, pct: (xp / BOT_MEDIUM_FROM_XP) * 100, next: BOT_MEDIUM_FROM_XP };
}

const GUIDE: { cards: CardType[]; text: string }[] = [
  { cards: ['defuse'], text: 'تفكّ القنبلة التي سحبتها، وتعيدها سراً إلى الرزمة في المكان الذي تختاره.' },
  { cards: ['nope'], text: 'تلغي بطاقة لعبها غيرك. يمكن الرد على الرد، وعدد فردي من الردود يُلغي الفعل.' },
  { cards: ['attack'], text: 'تنهي دورك بلا سحب، ويلعب اللاعب التالي دورين.' },
  { cards: ['skip'], text: 'تنهي دورك بلا سحب.' },
  { cards: ['shuffle'], text: 'تخلط رزمة السحب.' },
  { cards: ['peek'], text: 'تشوف أعلى ثلاث بطاقات من الرزمة سراً.' },
  { cards: ['cat_dalla', 'cat_ghutra', 'cat_pearl', 'cat_ship'], text: 'زوج من القطة نفسها يسرق لك بطاقة عشوائية من لاعب تختاره.' },
  { cards: ['bomb'], text: 'سحبتها وما عندك تفكيك؟ تخرج من اللعب.' },
];

export function Home({ app, onExit }: { app: CbApp; onExit?: () => void }) {
  const [profile, setProfile] = useState(() => {
    const p = loadProfile();
    if (p.name.trim()) return p;
    const guest = { name: `ضيف ${100 + Math.floor(Math.random() * 900)}`, avatar: p.avatar };
    saveProfile(guest); // لاعب جديد بلا اسم: نعطيه اسم ضيف وله تغييره من بطاقته
    return guest;
  });
  const [draftName, setDraftName] = useState(profile.name);
  const [draftAvatar, setDraftAvatar] = useState(profile.avatar);
  const [code, setCode] = useState(invited);
  const [panel, setPanel] = useState<Panel>(null);
  useEffect(() => { void app.refreshWallet(); /* عند فتح الرئيسية فقط (بعد المباراة يتحدّث الرصيد) */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.uid]);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const settings = useSettings();
  const xp = app.xp?.cb ?? 0;
  const lv = levelOf(xp);
  const link = `${location.origin}/catbomb.html`;

  const open = (p: Panel) => { setErr(''); if (p === 'profile') { setDraftName(profile.name); setDraftAvatar(profile.avatar); } setPanel(p); };
  const saveDraft = () => {
    if (!draftName.trim()) { setErr('اكتب اسمك أولاً.'); return; }
    const p = { name: draftName.trim(), avatar: draftAvatar };
    saveProfile(p); setProfile(p); setErr(''); setPanel(null);
  };
  const join = (e: FormEvent) => { e.preventDefault(); if (code.trim()) void app.join(profile.name, code, profile.avatar); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setErr('تعذّر النسخ. انسخ الرابط يدوياً من الأعلى.'); }
  };
  const share = () => { void navigator.share?.({ title: 'فجّرها', text: 'تعال العب معي فجّرها!', url: link }).catch(() => {}); };

  return (
    <main className="cb-home" data-testid="cb-home">
      <header className="cb-top2">
        <button className="cb-chip" data-testid="cb-profile-open" onClick={() => open('profile')} aria-label={`${profile.name}، تعديل الاسم والصورة`}>
          {app.wallet?.equipped.pic
            ? <Avatar index={profile.avatar} name={profile.name} size={46} pic={app.wallet.equipped.pic} frame={app.wallet.equipped.frame} />
            : <span className={`cb-chip-ring ${app.wallet?.equipped.frame ? app.wallet.equipped.frame.replace('_', '-') : ''}`}><img className="cb-chip-av" src={img.avatar} alt="" width="44" height="44" /></span>}
          <span className="cb-chip-txt">
            <b data-testid="cb-profile-name">{profile.name}</b>
            <span className="cb-lvl" role="img" aria-label={`مستواك ${LEVEL_AR[lv.key]}، خبرتك ${xp}`}>
              <em>{LEVEL_NO[lv.key]}</em>
              <span className="cb-bar"><i style={{ width: `${Math.max(6, lv.pct)}%` }} /></span>
            </span>
            <small className="cb-xp-s" data-testid="cb-xp">{app.xp ? xp : '…'} خبرة</small>
          </span>
        </button>
        <div className="cb-xp-pill">
          <img src={img.coin} alt="" width="30" height="30" />
          <span data-testid="cb-coins" aria-label="رصيدك من العملات">{app.wallet ? app.wallet.coins : '…'}</span>
          <button type="button" className="cb-plus" data-testid="cb-plus" aria-label="افتح المتجر" onClick={() => open('store')}>+</button>
        </div>
      </header>

      <h1 className="cb-title"><img src={img.logo} alt="فجّرها" width="240" height="149" /></h1>
      <p className="cb-tag">احذر الانفجار.. وكن القط!</p>

      <div className="cb-hero">
        {app.wallet?.dailyReady && <button className="cb-daily" data-testid="cb-daily" disabled={app.busy} onClick={() => void app.claimDaily()}>🎁 مكافأة اليوم +{app.wallet.dailyAmount}</button>}
        <img className="h-crate" src={img.crate} alt="" aria-hidden="true" />
        <img className="h-bomb" src={img.bomb} alt="" aria-hidden="true" />
        <img className="h-cat" src={img.cat} alt="" aria-hidden="true" />
      </div>

      {err && !panel && <p className="cb-err" role="alert">{err}</p>}

      <button className="cb-art cb-play" data-testid="cb-solo" disabled={app.busy} onClick={() => void app.createBot(profile.name, profile.avatar)}>
        <img src={img.play} alt="العب الآن!" />
      </button>
      <p className="cb-play-note" data-testid="cb-solo-note">ضد البوت بحسب خبرتك · مستواك: {LEVEL_AR[lv.key]}</p>

      <div className="cb-two">
        <form className="cb-join-art" onSubmit={join}>
          <img src={img.join} alt="" />
          <label htmlFor="cb-code" className="cb-sr">رمز الغرفة</label>
          <input id="cb-code" data-testid="cb-join-code" value={code} maxLength={5} placeholder="K4821" dir="ltr" autoComplete="off" onChange={(e) => setCode(e.target.value.toUpperCase())} />
          <button type="submit" data-testid="cb-join" disabled={app.busy || !code.trim()} aria-label="انضم إلى الغرفة"><span className="cb-sr">انضم</span></button>
        </form>
        <button className="cb-art cb-create" data-testid="cb-create" disabled={app.busy} onClick={() => void app.create(profile.name, profile.avatar)}>
          <img src={img.create} alt="إنشاء غرفة" />
        </button>
      </div>

      <button className="cb-art cb-rules-btn" data-testid="cb-rules" onClick={() => open('rules')}>
        <img src={img.rules} alt="قواعد اللعبة" />
      </button>

      <nav className="cb-nav" aria-label="التنقل">
        <button className="cb-art" data-testid="cb-nav-settings" onClick={() => open('settings')}><img src={img.navSettings} alt="الإعدادات" /></button>
        <button className="cb-art" data-testid="cb-nav-invite" onClick={() => { setCopied(false); open('invite'); }}><img src={img.navFriends} alt="ادعُ أصحابك" /></button>
        <span className="on" aria-current="page"><PawIcon /><span>الرئيسية</span></span>
        <button className="cb-art" data-testid="cb-nav-store" onClick={() => open('store')}><img src={img.navStore} alt="المتجر" /></button>
        <button className="cb-art" data-testid="cb-nav-cards" onClick={() => open('cards')}><img src={img.navCards} alt="البطاقات" /></button>
      </nav>

      {panel === 'store' && <Store app={app} onClose={() => setPanel(null)} />}
      {panel === 'rules' && <Rules onClose={() => setPanel(null)} />}

      {panel === 'cards' && (
        <Dialog title="دليل البطاقات" onClose={() => setPanel(null)}>
          <ul className="cb-guide" data-testid="cb-guide">
            {GUIDE.map((g) => (
              <li key={g.cards[0]}>
                <span className="faces">{g.cards.map((c) => <CardFace key={c} type={c} small />)}</span>
                <span><b>{g.cards.length > 1 ? 'القطط الأربع' : cardName(g.cards[0])}</b><br />{g.text}</span>
              </li>
            ))}
          </ul>
          <div className="cb-row"><button className="cb-btn gold" onClick={() => setPanel(null)}>تمام</button></div>
        </Dialog>
      )}

      {panel === 'invite' && (
        <Dialog title="ادعُ أصحابك" onClose={() => setPanel(null)}>
          <p>أرسل لهم رابط اللعبة. وإذا أنشأت غرفة، أرسل لهم رمزها وينضمون منه مباشرة.</p>
          <input className="cb-linkbox" data-testid="cb-link" readOnly dir="ltr" value={link} onFocus={(e) => e.currentTarget.select()} aria-label="رابط اللعبة" />
          {err && <p className="cb-err" role="alert">{err}</p>}
          <div className="cb-row">
            <button className="cb-btn gold" data-testid="cb-copy-link" onClick={() => void copy()}>{copied ? 'نُسخ الرابط' : 'انسخ الرابط'}</button>
            {typeof navigator.share === 'function' && <button className="cb-btn" data-testid="cb-share" onClick={share}>مشاركة</button>}
            <button className="cb-btn quiet" onClick={() => setPanel(null)}>إغلاق</button>
          </div>
        </Dialog>
      )}

      {panel === 'settings' && (
        <Dialog title="الإعدادات" onClose={() => setPanel(null)}>
          <div className="cb-set">
            <label className="cb-toggle"><input type="checkbox" data-testid="cb-sound" checked={settings.sound} onChange={(e) => updateSettings({ sound: e.target.checked })} /><span>الأصوات</span></label>
            <label className="cb-field"><span>مستوى الصوت</span>
              <input type="range" min="0" max="1" step="0.1" value={settings.volume} disabled={!settings.sound} onChange={(e) => updateSettings({ volume: Number(e.target.value) })} />
            </label>
            <button className="cb-btn" data-testid="cb-edit-profile" onClick={() => open('profile')}>تعديل الاسم والصورة</button>
            {onExit && <button className="cb-btn" data-testid="cb-exit" onClick={onExit}>الرجوع إلى صكّها</button>}
          </div>
          <div className="cb-row"><button className="cb-btn quiet" onClick={() => setPanel(null)}>إغلاق</button></div>
        </Dialog>
      )}

      {panel === 'profile' && (
        <Dialog title="اسمك وصورتك" onClose={() => setPanel(null)}>
          <label className="cb-field">
            <span>اسمك في اللعبة</span>
            <input data-testid="cb-name" value={draftName} maxLength={20} autoComplete="off" onChange={(e) => setDraftName(e.target.value)} />
          </label>
          <fieldset className="cb-avatars">
            <legend>صورتك</legend>
            {Array.from({ length: 10 }, (_, i) => (
              <label key={i} className={draftAvatar === i ? 'on' : ''} style={{ ['--c' as string]: avatarColor(i) }}>
                <input type="radio" name="avatar" checked={draftAvatar === i} onChange={() => setDraftAvatar(i)} aria-label={`صورة ${i + 1}`} />
                <Avatar index={i} name={draftName || '؟'} size={38} />
              </label>
            ))}
          </fieldset>
          {err && <p className="cb-err" role="alert">{err}</p>}
          <div className="cb-row">
            <button className="cb-btn gold" data-testid="cb-profile-save" onClick={saveDraft}>حفظ</button>
            <button className="cb-btn quiet" onClick={() => setPanel(null)}>إلغاء</button>
          </div>
        </Dialog>
      )}
    </main>
  );
}
