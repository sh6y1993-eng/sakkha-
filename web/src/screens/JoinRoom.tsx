import { useEffect, useState } from 'react';

const LEN = 4;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;
const VALID = /^[0-9]$/;

/**
 * «ادخل رمز الغرفة». الأزرار فعلية: لوحة الأرقام تكتب في الخانات، الحذف يمسح خانة،
 * و«انضمام الآن» لا يعمل إلا إذا اكتمل الرمز (4 أرقام) ثم ينفّذ joinRoom على الخادم.
 * لوحة مفاتيح الجهاز واللصق يعملان أيضاً (أرقام فقط).
 */
export function JoinRoom({ busy, onJoin, onClose }: { busy: boolean; onJoin: (code: string) => void; onClose: () => void }) {
  const [code, setCode] = useState('');
  const ready = code.length === LEN;

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'Backspace') setCode((c) => c.slice(0, -1));
      else if (e.key === 'Enter') { if (code.length === LEN && !busy) onJoin(code); }
      else if (e.key.length === 1 && VALID.test(e.key.toUpperCase())) setCode((c) => (c.length < LEN ? c + e.key.toUpperCase() : c));
    };
    const paste = (e: ClipboardEvent) => {
      const t = [...(e.clipboardData?.getData('text') ?? '').toUpperCase()].filter((ch) => VALID.test(ch)).join('').slice(0, LEN);
      if (t) setCode(t);
    };
    addEventListener('keydown', key); addEventListener('paste', paste);
    return () => { removeEventListener('keydown', key); removeEventListener('paste', paste); };
  }, [code, busy, onJoin, onClose]);

  const press = (k: string) => setCode((c) => (k === 'del' ? c.slice(0, -1) : c.length < LEN ? c + k : c));

  return (
    <div className="jr" role="dialog" aria-modal="true" aria-label="ادخل رمز الغرفة">
      <button className="jr-x" aria-label="رجوع" onClick={onClose}>
        <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
      <div className="jr-in">
        <section className="jr-card">
          <h2>ادخل رمز الغرفة</h2>
          <div className="jr-tiles" dir="ltr" role="group" aria-label="رمز الغرفة">
            {Array.from({ length: LEN }, (_, i) => (
              <span key={i} className={i === Math.min(code.length, LEN - 1) ? 'on' : ''}>{code[i] ?? ''}</span>
            ))}
          </div>
        </section>
        <div className="jr-pad" dir="ltr">
          {KEYS.map((k, i) => k === '' ? <span key={i} /> : (
            <button key={k} onClick={() => press(k)} aria-label={k === 'del' ? 'حذف' : k}>
              <img src={`/join/k${k}.webp`} alt="" draggable={false} />
            </button>
          ))}
        </div>
        <button className={`jr-go${ready ? ' ready' : ''}`} disabled={!ready || busy} onClick={() => onJoin(code)}>
          {ready ? <span>انضمام الآن</span> : <img src="/join/join-off.webp" alt="انضمام الآن" draggable={false} />}
        </button>
      </div>
    </div>
  );
}
