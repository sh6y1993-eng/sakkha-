import { useEffect, useRef, type ReactNode } from 'react';

export function Dialog({ title, onClose, children }: { title: string; onClose?: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose?.(); }}
      // قرار الحماية إلزامي: المتصفح قد يغلق النافذة بضغط Escape مرتين
      onClose={() => { if (!onClose && ref.current?.isConnected) ref.current.showModal(); }}>
      <h2>{title}</h2>
      {children}
      {onClose && <button type="button" className="btn quiet" onClick={onClose}>إغلاق</button>}
    </dialog>
  );
}
