import { useEffect } from 'react';
import { openCatBomb } from '../gameMode';

/**
 * أنماط اللعب. «1 ضد 1 سريع» و«تحدي الأصدقاء» يعملان فعلاً.
 * «1 ضد 1» يفتح اختيار الخصم (لاعب أو الذكاء الاصطناعي) في Home.
 * «لي فجّرها» لعبة مستقلة (من 2 إلى 6 لاعبين) تفتح بتصميمها الخاص، وتشارك صكّها الحساب والاسم فقط.
 * البطولة والتدريب غير مبنيين بعد (قواعدهما لم تُحدَّد)، لذلك تظهر معطّلة وبعبارة «قريباً».
 */
export function Modes({ busy, onQuick, onFriends, onClose }: {
  busy: boolean; onQuick: () => void; onFriends: () => void; onClose: () => void;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [onClose]);

  return (
    <div className="modes" role="dialog" aria-modal="true" aria-label="أنماط اللعب">
      <div className="modes-stage five">
        <h1 className="modes-title">أنماط اللعب</h1>
        <button className="modes-back" aria-label="رجوع" onClick={onClose}>
          <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
        </button>
        <button className="mode m1" disabled={busy} onClick={onQuick} aria-label="1 ضد 1 سريع">
          <img src="/modes/quick.webp" alt="" />
        </button>
        <button className="mode m2" onClick={onFriends} aria-label="تحدي الأصدقاء">
          <img src="/modes/friends.webp" alt="" />
        </button>
        <button className="mode m3 soon" disabled aria-label="البطولة الأسبوعية — قريباً">
          <img src="/modes/tournament.webp" alt="" /><span>قريباً</span>
        </button>
        <button className="mode m4 soon" disabled aria-label="طور التدريب — قريباً">
          <img src="/modes/training.webp" alt="" /><span>قريباً</span>
        </button>
        <button className="mode m5" onClick={openCatBomb} aria-label="لي فجّرها: لعبة جماعية من 2 إلى 6 لاعبين" data-testid="mode-catbomb">
          <span className="cbm-card" aria-hidden="true">
            <svg className="cbm-art" viewBox="0 0 120 120" fill="none">
              <path d="M30 40 L38 14 L56 32 Z M90 40 L82 14 L64 32 Z" fill="#241a33" stroke="#d9a441" strokeWidth="3" strokeLinejoin="round" />
              <circle cx="60" cy="72" r="38" fill="#241a33" stroke="#d9a441" strokeWidth="3.5" />
              <path d="M60 34 C60 22 70 20 76 12" stroke="#f1e3c6" strokeWidth="3.5" strokeLinecap="round" />
              <circle cx="78" cy="10" r="6" fill="#ff6a2b" />
              <circle cx="78" cy="10" r="2.6" fill="#ffe08a" />
              <ellipse cx="46" cy="70" rx="5" ry="7" fill="#f1e3c6" /><ellipse cx="74" cy="70" rx="5" ry="7" fill="#f1e3c6" />
              <path d="M52 88 Q60 95 68 88" stroke="#f1e3c6" strokeWidth="3.5" strokeLinecap="round" />
            </svg>
            <span className="cbm-text"><b>لي فجّرها</b><small>من 2 إلى 6 لاعبين</small></span>
          </span>
        </button>
      </div>
    </div>
  );
}
