import { useEffect, useState } from 'react';
import { backend } from '@backend';
import { updateSettings, useSettings } from '../settings';

/** صور اللاعبين الأربع الظاهرة في الاختيار. الصورة الخامسة للخصم الآلي فقط ولا تُختار. */
export const PLAYER_AVATARS = ['/login/avatar1.webp', '/login/avatar2.webp', '/login/avatar3.svg', '/login/avatar4.svg'];
export const AVATARS = [...PLAYER_AVATARS, '/login/ai.svg'];

/**
 * شاشة تسجيل الدخول. الدخول في صكّها مجهول (بلا حساب): الاسم والصورة يُحفظان على جهازك،
 * والاسم هو ما يراه خصمك في المباراة.
 */
export function Login({ onDone }: { onDone: () => void }) {
  const { name, avatar } = useSettings();
  const [asked, setAsked] = useState(false);
  const [social, setSocial] = useState(false);
  const [providers, setProviders] = useState<{ google: boolean; apple: boolean } | null>(null);
  const [socialError, setSocialError] = useState('');

  useEffect(() => { backend?.providers?.().then(setProviders, () => setProviders({ google: false, apple: false })); }, []);
  const anyProvider = !!providers && (providers.google || providers.apple);

  async function viaProvider(p: 'google' | 'apple') {
    setSocialError('');
    try { await backend!.signInWithProvider!(p); }
    catch { setSocialError('تعذّر فتح صفحة الدخول. حاول مرة أخرى.'); }
  }

  function enter(finalName: string) {
    updateSettings({ name: finalName });
    onDone();
  }
  function guest() {
    enter(`ضيف ${100 + Math.floor(Math.random() * 900)}`);
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) { setAsked(true); document.getElementById('login-name')?.focus(); return; }
    enter(clean);
  }

  return (
    <main className="login">
      <div className="login-stage">
        <h1 className="login-title">تسجيل الدخول</h1>

        <div className="login-avatars" role="radiogroup" aria-label="اختر صورتك">
          {PLAYER_AVATARS.map((src, i) => (
            <button key={src} type="button" role="radio" aria-checked={avatar === i} aria-label={`الصورة ${i + 1}`}
              className={`login-av a${i}${avatar === i ? ' on' : ''}`} onClick={() => updateSettings({ avatar: i })}>
              <img src={src} alt="" />
            </button>
          ))}
        </div>

        <form className="login-form" onSubmit={submit} noValidate>
          <button type="button" className="login-btn blue" onClick={guest}>تسجيل كضيف</button>
          <button type="button" className="login-social" onClick={() => setSocial(true)} aria-describedby={social ? 'login-social-note' : undefined}>
            <img src="/login/google-apple.png" alt="تسجيل عبر Google/Apple" />
          </button>
          {social && !anyProvider && (
            <p id="login-social-note" className="login-error" role="status">
              {providers ? 'الدخول عبر Google/Apple غير مفعّل بعد. استخدم الضيف أو اكتب اسمك.' : 'جاري التحقق…'}
            </p>
          )}
          {social && anyProvider && (
            <div className="login-providers">
              {providers!.google && <button type="button" className="login-btn white" onClick={() => void viaProvider('google')}>Google</button>}
              {providers!.apple && <button type="button" className="login-btn white" onClick={() => void viaProvider('apple')}>Apple</button>}
            </div>
          )}
          {socialError && <p className="login-error" role="alert">{socialError}</p>}
          <hr className="login-or" />
          <input id="login-name" className="login-input" value={name} maxLength={20} placeholder="اسم اللاعب"
            aria-label="اسم اللاعب" autoComplete="nickname" aria-invalid={asked && !name.trim()}
            onChange={(e) => updateSettings({ name: e.target.value })} />
          {asked && !name.trim() && <p className="login-error" role="alert">اكتب اسمك أولاً.</p>}
          <button type="submit" className="login-btn orange">دخول</button>
        </form>
      </div>
    </main>
  );
}
