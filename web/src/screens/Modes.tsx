import { useEffect } from 'react';

/**
 * أنماط اللعب. «1 ضد 1 سريع» و«تحدي الأصدقاء» يعملان فعلاً.
 * «1 ضد 1» يفتح اختيار الخصم (لاعب أو الذكاء الاصطناعي) في Home.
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
      <div className="modes-stage">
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
      </div>
    </div>
  );
}
