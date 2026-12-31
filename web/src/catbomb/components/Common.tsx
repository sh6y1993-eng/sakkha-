import { useEffect, useRef, useState } from 'react';
import { PIC_GLYPH } from '../shop';

/** عدّاد تنازلي لموعد مطلق بتوقيت الخادم (offset = خادم − جهاز). */
export function useCountdown(deadline: number | null, offset: number): number | null {
  const [, force] = useState(0);
  useEffect(() => {
    if (deadline === null) return;
    const id = setInterval(() => force((n) => n + 1), 200);
    return () => clearInterval(id);
  }, [deadline]);
  return deadline === null ? null : Math.max(0, deadline - (Date.now() + offset));
}

export function TimerBar({ deadline, offset, total, label }: { deadline: number | null; offset: number; total: number; label: string }) {
  const left = useCountdown(deadline, offset);
  if (left === null) return null;
  const pct = Math.min(100, (left / total) * 100);
  return (
    <div className="cb-timer" role="timer" aria-label={`${label}: ${Math.ceil(left / 1000)} ثانية`}>
      <i style={{ width: `${pct}%` }} className={pct < 25 ? 'low' : ''} />
      <b>{Math.ceil(left / 1000)}</b>
    </div>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="cb-scrim" onClick={onClose}>
      <div className="cb-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

const AV = ['#d9a441', '#c9421f', '#1f7a74', '#7b4fb0', '#2f6fb3', '#b9822a', '#2f8f4a', '#d4577a', '#6d7f8c', '#8a4b25'];
export const avatarColor = (i: number) => AV[((i % 10) + 10) % 10];
export function Avatar({ index, name, size = 40, pic, frame }: { index: number; name: string; size?: number; pic?: string | null; frame?: string | null }) {
  const glyph = pic ? PIC_GLYPH[pic] : undefined;
  return (
    <span className={`cb-avatar${frame ? ` ${frame.replace('_', '-')}` : ''}`} aria-hidden="true"
      style={{ background: glyph ? '#241a33' : avatarColor(index), width: size, height: size, fontSize: size * 0.5 }}>
      {glyph ?? [...name][0] ?? '؟'}
    </span>
  );
}
