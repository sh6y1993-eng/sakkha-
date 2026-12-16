import { useEffect, useState } from 'react';

const MIN_MS = 800;
/** كل صور الشاشات الأولى تُحمَّل أثناء شاشة البداية حتى تظهر لاحقاً فوراً. */
const IMAGES = [
  '/splash/orn-top.webp', '/splash/orn-bottom.webp', '/splash/logo.webp', '/splash/tagline.webp',
  '/login/avatar1.webp', '/login/avatar2.webp', '/login/avatar3.svg', '/login/avatar4.svg', '/login/ai.svg', '/login/google-apple.png',
  '/tutorial/cards.webp', '/tutorial/demo.webp',
  '/match/rules.webp', '/match/card-joker.webp', '/match/card-burn.webp', '/match/card-shield.webp', '/match/card-killer.webp', '/lobby/bg.webp', '/lobby/swap.webp', '/lobby/coin.webp', '/join/join-off.webp', ...['0','1','2','3','4','5','6','7','8','9','del'].map((k) => `/join/k${k}.webp`), '/room/toggle.webp', '/room/create.webp', '/room/players.webp', '/modes/bg.jpg', '/modes/quick.webp', '/modes/friends.webp', '/modes/tournament.webp', '/modes/training.webp',
  ...['bg.jpg', 'topbar.png', 'chest.png', 'coin.png', 'gem.png', 'cards.png', 'trophy.png', 'banner-gift.png', 'calendar.png', 'gift.png', 'invites.png', 'nav-home.png', 'nav-cards.png'].map((f) => `/home/${f}`),
];

/**
 * شاشة البداية. شريط التقدّم يعكس خطوات فعلية: بدء التطبيق، تحميل الخطوط والصور،
 * ثم جاهزية الاتصال (تسجيل الدخول أو فشله). لا يزيد بمؤقّت وهمي.
 */
export function Splash({ ready }: { ready: boolean }) {
  const [fonts, setFonts] = useState(false);
  const [images, setImages] = useState(false);
  const [waited, setWaited] = useState(false);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setWaited(true), MIN_MS);
    const f = (document as Document & { fonts?: FontFaceSet }).fonts;
    (f ? f.ready : Promise.resolve()).then(() => setFonts(true), () => setFonts(true));
    // الصور تُعدّ جاهزة عند اكتمال تحميلها (أو فشله حتى لا نعلق)
    Promise.all(IMAGES.map((src) => new Promise<void>((done) => {
      const img = new Image();
      img.onload = img.onerror = () => done();
      img.src = src;
    }))).then(() => setImages(true));
    return () => clearTimeout(t);
  }, []);

  const progress = 10 + (fonts ? 25 : 0) + (images ? 25 : 0) + (ready ? 40 : 0);
  const done = progress === 100 && waited;
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setGone(true), 400);
    return () => clearTimeout(t);
  }, [done]);

  if (gone) return null;
  return (
    <div className={`splash${done ? ' out' : ''}`} role="status" aria-label="جاري التحميل">
      <div className="splash-stage">
        <img className="splash-orn top" src="/splash/orn-top.webp" alt="" />
        <img className="splash-orn bottom" src="/splash/orn-bottom.webp" alt="" />
        <img className="splash-logo" src="/splash/logo.webp" alt="صَكّها SAKKHA" />
        <img className="splash-tag" src="/splash/tagline.webp" alt="عبّها بذكاء .. وخلّك صمكها!" />
        <p className="splash-label">جاري التحميل ..</p>
        <div className="splash-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <div className="splash-fill" style={{ width: `${progress}%` }} />
        </div>
      </div>
    </div>
  );
}
