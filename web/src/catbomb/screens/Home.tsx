import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  CONSECUTIVE_TIMEOUTS_TO_WITHDRAW, HAND_SIZE, MAX_PLAYERS, MIN_PLAYERS, NOPE_WINDOW_MS, REINSERT_MS, TURN_MS, XP_COMPLETED, XP_WIN,
  BOT_HARD_FROM_XP, BOT_MEDIUM_FROM_XP, BOT_XP_DAILY_CAP, BOT_XP_WIN, BOT_XP_COMPLETED, LEVEL_AR,
} from '../../../../supabase/functions/_shared/catbomb/constants';
import { Avatar, Dialog, avatarColor } from '../components/Common';
import { CardFace } from '../components/CardFace';
import { HomeArt, PawIcon } from '../components/HomeArt';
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

type Panel = 'rules' | 'cards' | 'settings' | 'invite' | 'profile' | null;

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

function NavIcon({ d }: { d: string }) {
  return <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
}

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
          <Avatar index={profile.avatar} name={profile.name} size={40} />
          <span className="cb-chip-txt">
            <b data-testid="cb-profile-name">{profile.name}</b>
            <span className="cb-bar" role="img" aria-label={`مستواك ${LEVEL_AR[lv.key]}، خبرتك ${xp}`}><i style={{ width: `${Math.max(6, lv.pct)}%` }} /></span>
          </span>
        </button>
        <div className="cb-xp-pill" data-testid="cb-xp" title="خبرتك في فجّرها">
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8z" fill="#ffd23f" stroke="#a8721a" strokeWidth="1.5" strokeLinejoin="round" /></svg>
          <span>{app.xp ? xp : '…'}</span>
          <small>خبرة</small>
        </div>
      </header>

      <h1 className="cb-title">فجّرها</h1>
      <p className="cb-latin" aria-hidden="true">FAJJIRHA</p>
      <p className="cb-tag">احذر الانفجار… وانتبه للقط!</p>

      <HomeArt />

      {err && !panel && <p className="cb-err" role="alert">{err}</p>}

      <button className="cb-play" data-testid="cb-solo" disabled={app.busy} onClick={() => void app.createBot(profile.name, profile.avatar)}>العب الآن!</button>
      <p className="cb-play-note" data-testid="cb-solo-note">ضد البوت بحسب خبرتك · مستواك: {LEVEL_AR[lv.key]}</p>

      <div className="cb-two">
        <form className="cb-tile blue" onSubmit={join}>
          <label htmlFor="cb-code">انضمام برمز</label>
          <div className="cb-codeline">
            <input id="cb-code" data-testid="cb-join-code" value={code} maxLength={5} placeholder="K4821" dir="ltr" autoComplete="off" onChange={(e) => setCode(e.target.value.toUpperCase())} />
            <button type="submit" data-testid="cb-join" disabled={app.busy || !code.trim()} aria-label="انضم إلى الغرفة">ادخل</button>
          </div>
        </form>
        <button className="cb-tile blue" data-testid="cb-create" disabled={app.busy} onClick={() => void app.create(profile.name, profile.avatar)}>
          <span>إنشاء غرفة</span>
          <small>وأرسل الرمز لأصحابك</small>
        </button>
      </div>

      <button className="cb-rules-btn" data-testid="cb-rules" onClick={() => open('rules')}>قواعد اللعبة</button>

      <nav className="cb-nav" aria-label="التنقل">
        <button data-testid="cb-nav-settings" onClick={() => open('settings')}><NavIcon d="M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z" /><span>الإعدادات</span></button>
        <button data-testid="cb-nav-invite" onClick={() => { setCopied(false); open('invite'); }}><NavIcon d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8" /><span>ادعُ أصحابك</span></button>
        <span className="on" aria-current="page"><PawIcon /><span>الرئيسية</span></span>
        <button data-testid="cb-nav-cards" onClick={() => open('cards')}><NavIcon d="M4 6a2 2 0 012-2h9a2 2 0 012 2v12a2 2 0 01-2 2H6a2 2 0 01-2-2zM20 8v10a2 2 0 01-2 2" /><span>البطاقات</span></button>
      </nav>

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
