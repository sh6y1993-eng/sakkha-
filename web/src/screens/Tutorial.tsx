import { useEffect, useRef, useState } from 'react';

const SEEN_KEY = 'sakkha.tutorial';
export const tutorialSeen = () => { try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return true; } };
const markSeen = () => { try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* غير متاح */ } };

const NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

/** شرح اللعبة بثلاث خطوات. النص مطابق لقواعد اللعبة المعتمدة في شاشة القواعد. */
export function Tutorial({ onClose }: { onClose: () => void }) {
  const [page, setPage] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const last = page === 2;

  useEffect(() => { stage.current?.focus(); }, []);
  function close() { markSeen(); onClose(); }
  /** النقر على أي مكان في الشاشة = الانتقال للخطوة التالية (وفي الأخيرة: ابدأ اللعب). */
  function advance() { if (last) close(); else setPage(page + 1); }

  const heading = [
    ['طريقة اللعب:', 'غطّ أرقامك من 1 إلى 9!'],
    ['دورك:', 'اسحب ورقة وغطّ خانتها'],
    ['بطاقات خاصة', 'تقلب الموازين'],
  ][page];

  return (
    <div className="tut" role="dialog" aria-modal="true" aria-label="شرح اللعبة"
      onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) advance(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
      <div className="tut-stage" ref={stage} tabIndex={-1}>
        {!last && <button className="tut-skip" onClick={close}>تخطّي</button>}
        <img className="tut-cards" src="/tutorial/cards.webp" alt="" />
        <h2 className="tut-title">{heading[0]}<br />{heading[1]}</h2>

        <div className={`tut-panel${page ? ' tall' : ''}`}>
          {page === 0 && (
            <>
              <ol className="tut-nums" aria-label="الأرقام من 1 إلى 9">
                {NUMBERS.map((n) => <li key={n} className={n === 1 ? 'on' : ''}>{n}</li>)}
              </ol>
              <img className="tut-demo" src="/tutorial/demo.webp" alt="ورقة تُسحب من الرزمة وتغطي خانتها" />
            </>
          )}
          {page === 1 && (
            <div className="tut-text">
              <img className="tut-demo small" src="/tutorial/demo.webp" alt="" />
              <p>الرقم المسحوب يغطي خانته الفارغة في لوحتك.</p>
              <p>إذا كانت الخانة مغطاة فهو مكرر: تُحسب عليك قيمته بالدينار ويعود الخانة فارغة.</p>
              <p>أول من يغطي الخانات التسع يفوز.</p>
            </div>
          )}
          {page === 2 && (
            <div className="tut-text specials">
              <p><b>الجوكر</b> يغطي أي خانة فارغة عندك.</p>
              <p><b>الحرق</b> يزيل رقماً من لوحة خصمك. لا يصيب الجوكر.</p>
              <p><b>الحماية</b> تقرر استخدامها ضد المكرر أو الحرق.</p>
              <p><b>قاتل الجوكر</b> يزيل جوكراً من لوحة خصمك.</p>
            </div>
          )}
        </div>

        <div className="tut-dots">
          {[0, 1, 2].map((i) => (
            <button key={i} className={i === page ? 'on' : ''} aria-label={`الخطوة ${i + 1}`}
              aria-current={i === page} onClick={() => setPage(i)} />
          ))}
        </div>
        <button className="tut-next" onClick={advance}>
          {last ? 'ابدأ اللعب' : 'التالي'}
        </button>
      </div>
    </div>
  );
}
