import { useEffect, useState } from 'react';
import { backend } from '@backend';
import { useDoc, useList } from '../hooks';
import { updateSettings, useSettings } from '../settings';
import { CHALLENGE_TARGET, TITLES, kuwaitDay, type Stats } from '../titles';
import { PLAYER_AVATARS } from './Login';

export interface Friend { uid: string; name: string; code: string }
export interface Invite { fromUid: string; fromName: string; code: string }
type Enter = (fn: 'quickMatch' | 'createRoom' | 'joinRoom', data: object, opts?: { invite?: string; dismiss?: boolean }) => void;

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [onClose]);
  return (
    <div className="sheet-back" role="presentation" onClick={onClose}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header><h2>{title}</h2><button className="x" aria-label="إغلاق" onClick={onClose}>×</button></header>
        <div className="sheet-body">{children}</div>
      </section>
    </div>
  );
}

export function useStats(uid: string) {
  return useDoc<Stats>(`playerStats/${uid}`).data;
}

/** عدد أيام الإنجاز يفتح الألقاب. */
export const unlocked = (days: number) => TITLES.map((t) => days >= t.need);

export function Challenge({ stats, onClose }: { stats?: Stats; onClose: () => void }) {
  const today = kuwaitDay();
  const n = Math.min(stats?.daily?.[today] ?? 0, CHALLENGE_TARGET);
  const days = stats?.challengeDays ?? 0;
  const next = TITLES.find((t) => t.need > days);
  return (
    <Sheet title="التحدي اليومي" onClose={onClose}>
      <p className="lead">العب {CHALLENGE_TARGET} مباريات كاملة اليوم. يبدأ يوم جديد عند منتصف الليل بتوقيت الكويت.</p>
      <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={CHALLENGE_TARGET} aria-valuenow={n} aria-label="تقدّم التحدي اليومي">
        <i style={{ width: `${(n / CHALLENGE_TARGET) * 100}%` }} />
      </div>
      <p className="big">{n} / {CHALLENGE_TARGET}{n >= CHALLENGE_TARGET && ' — أنجزت تحدي اليوم'}</p>
      <p>أيام الإنجاز: <b>{days}</b></p>
      <p>{next ? `اللقب القادم «${next.name}» عند ${next.need} ${next.need === 1 ? 'يوم' : 'أيام'} إنجاز.` : 'فتحت كل الألقاب.'}</p>
      <p className="note">تُحسب المباريات التي انتهت فعلاً فقط؛ من يغادر في منتصف المباراة لا تُحسب له.</p>
    </Sheet>
  );
}

export function Rewards({ days, onClose, goStore }: { days: number; onClose: () => void; goStore: () => void }) {
  const have = unlocked(days);
  return (
    <Sheet title="الجوائز" onClose={onClose}>
      <p className="lead">الجوائز ألقاب تظهر لك بجانب اسمك، وتُفتح بإنجاز التحدي اليومي.</p>
      <ul className="rows">
        {TITLES.map((t, i) => (
          <li key={t.name} className={have[i] ? 'on' : 'off'}>
            <span>{t.name}</span>
            <small>{have[i] ? 'مفتوح' : `يُفتح عند ${t.need} أيام إنجاز`}</small>
          </li>
        ))}
      </ul>
      <button className="btn gold" onClick={goStore}>افتح المتجر</button>
    </Sheet>
  );
}

export function Store({ days, onClose }: { days: number; onClose: () => void }) {
  const { avatar, title } = useSettings();
  const have = unlocked(days);
  return (
    <Sheet title="المتجر" onClose={onClose}>
      <p className="lead">لا شراء ولا عملات: كل ما هنا يُفتح باللعب.</p>
      <h3>صور اللاعب</h3>
      <div className="gallery" role="radiogroup" aria-label="صورتك">
        {PLAYER_AVATARS.map((src, i) => (
          <button key={src} role="radio" aria-checked={avatar === i} className={avatar === i ? 'on' : ''} onClick={() => updateSettings({ avatar: i })}>
            <img src={src} alt="" /><span>{avatar === i ? 'مختارة' : 'اختر'}</span>
          </button>
        ))}
      </div>
      <p className="note">صور جديدة تُضاف هنا عند تجهيز رسوماتها.</p>
      <h3>الألقاب</h3>
      <ul className="rows" role="radiogroup" aria-label="لقبك">
        {TITLES.map((t, i) => (
          <li key={t.name} className={have[i] ? 'on' : 'off'}>
            <button role="radio" aria-checked={title === i} disabled={!have[i]} className={title === i ? 'pick on' : 'pick'} onClick={() => updateSettings({ title: i })}>
              <span>{t.name}</span>
              <small>{!have[i] ? `مقفل — ${t.need} أيام إنجاز` : title === i ? 'لقبك الحالي' : 'اختر'}</small>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

export function PrivateRoom({ code0, name, busy, onEnter, onClose }: { code0: string; name: string; busy: boolean; onEnter: Enter; onClose: () => void }) {
  const [code, setCode] = useState(code0);
  return (
    <Sheet title="غرفة خاصة" onClose={onClose}>
      <p className="lead">العب مع ربعك: أنشئ غرفة وأرسل لهم الكود، أو ادخل بكود من صديقك.</p>
      <button className="btn emerald" disabled={busy} onClick={() => onEnter('createRoom', { name })}>إنشاء غرفة</button>
      <form className="join" onSubmit={(e) => { e.preventDefault(); onEnter('joinRoom', { name, code }); }}>
        <label className="field">
          <span>كود الغرفة</span>
          <input className="code-input" dir="ltr" value={code} maxLength={6} autoCapitalize="characters" autoComplete="off"
            onChange={(e) => setCode(e.target.value.toUpperCase())} />
        </label>
        <button className="btn gold" disabled={busy || ![4, 6].includes(code.length)}>الانضمام لغرفة</button>
      </form>
    </Sheet>
  );
}

export function Friends({ uid, name, busy, onEnter, onClose }: { uid: string; name: string; busy: boolean; onEnter: Enter; onClose: () => void }) {
  const profile = useDoc<{ code: string }>(`profiles/${uid}`).data;
  const friends = useList<Friend>(`friends/${uid}`);
  const invite = useDoc<Invite>(`invites/${uid}`).data;
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [copied, setCopied] = useState(false);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    try {
      const r = await backend!.call<{ name: string }>('addFriend', { code });
      setMsg(`أضفت ${r.name} إلى أصدقائك.`);
      setCode('');
    } catch (err) {
      const m = (err as Error).message;
      setMsg(/[؀-ۿ]/.test(m) ? m : 'تعذّر الاتصال بالخادم.');
    }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(profile!.code); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* المتصفح منع النسخ */ }
  }

  return (
    <Sheet title="الأصدقاء" onClose={onClose}>
      {invite && (
        <div className="invite" role="status">
          <p><b>{invite.fromName}</b> يدعوك للعب.</p>
          <div className="row">
            <button className="btn gold" disabled={busy} onClick={() => onEnter('joinRoom', { name, code: invite.code }, { dismiss: true })}>قبول</button>
            <button className="btn quiet" onClick={() => void backend!.call('dismissInvite', {})}>رفض</button>
          </div>
        </div>
      )}
      <p className="lead">كودك للأصدقاء:</p>
      <div className="mycode">
        <code dir="ltr">{profile?.code ?? '…'}</code>
        <button className="btn quiet" disabled={!profile} onClick={() => void copy()}>{copied ? 'تم النسخ' : 'نسخ'}</button>
      </div>
      <form className="join" onSubmit={add}>
        <label className="field">
          <span>أضف صديقاً بكوده</span>
          <input className="code-input" dir="ltr" value={code} maxLength={6} autoCapitalize="characters" autoComplete="off"
            onChange={(e) => setCode(e.target.value.toUpperCase())} />
        </label>
        <button className="btn gold" disabled={code.length !== 6}>إضافة</button>
      </form>
      {msg && <p className="note" role="status">{msg}</p>}
      <h3>أصدقائي</h3>
      {friends === null || friends.length === 0
        ? <p className="note">ما عندك أصدقاء بعد. شارك كودك أو أضف كود صديقك.</p>
        : (
          <ul className="rows">
            {friends.map((f) => (
              <li key={f.uid} className="on">
                <span>{f.name}</span>
                <button className="btn quiet" disabled={busy} onClick={() => onEnter('createRoom', { name }, { invite: f.uid })}>ادعُه للعب</button>
              </li>
            ))}
          </ul>
        )}
    </Sheet>
  );
}
