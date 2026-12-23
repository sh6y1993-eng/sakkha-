import type { CardType } from '../../../../supabase/functions/_shared/catbomb/types';
import { cardName, isCat } from '../logic';

/** رسومات أصلية مبسطة لكل بطاقة (viewBox 64×64). القطط الأربعة قطط الديوانية، وكل قطة بقطعتها. */
function Cat({ children }: { children?: React.ReactNode }) {
  return (
    <g>
      <path d="M14 30 L18 8 L30 20 Q32 19.6 34 20 L46 8 L50 30 Q52 48 32 52 Q12 48 14 30Z" fill="#2c2233" />
      <circle cx="25" cy="33" r="3.2" fill="#f3d27a" /><circle cx="39" cy="33" r="3.2" fill="#f3d27a" />
      <ellipse cx="25" cy="33" rx="1" ry="2.6" fill="#16101f" /><ellipse cx="39" cy="33" rx="1" ry="2.6" fill="#16101f" />
      <path d="M30 40 L32 42 L34 40Z" fill="#e58aa0" />
      <path d="M32 42 Q29 46 26 45 M32 42 Q35 46 38 45" stroke="#f1e3c6" strokeWidth="1.2" fill="none" strokeLinecap="round" />
      {children}
    </g>
  );
}

function Art({ type }: { type: CardType }) {
  switch (type) {
    case 'attack': // عدّيها ودبّلها: انفجار الصفعة
      return <g><path d="M32 4l6 14 15-5-8 14 14 6-15 4 5 15-14-8-6 14-6-14-14 8 5-15-15-4 14-6-8-14 15 5z" fill="currentColor" /><path d="M24 34c0-8 3-14 8-14s8 6 8 14z" fill="#f1e3c6" /></g>;
    case 'skip':
      return <g fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round"><path d="M14 14l18 18-18 18" /><path d="M36 14l18 18-18 18" /></g>;
    case 'shuffle':
      return <g fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"><path d="M8 20h12c10 0 14 24 26 24h8M8 44h12c4 0 7-4 10-9M36 29c3-5 6-9 10-9h8" /><path d="M48 12l8 8-8 8M48 36l8 8-8 8" /></g>;
    case 'peek':
      return <g><path d="M4 32C14 16 50 16 60 32 50 48 14 48 4 32z" fill="#f1e3c6" stroke="currentColor" strokeWidth="4" /><circle cx="32" cy="32" r="10" fill="currentColor" /><circle cx="35" cy="29" r="3" fill="#f1e3c6" /></g>;
    case 'nope':
      return <g fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round"><circle cx="32" cy="32" r="22" /><path d="M16 48L48 16" /><path d="M24 26h16" strokeWidth="5" /></g>;
    case 'defuse': // تفكيك
      return <g><circle cx="18" cy="48" r="7" fill="none" stroke="currentColor" strokeWidth="5" /><circle cx="46" cy="48" r="7" fill="none" stroke="currentColor" strokeWidth="5" /><path d="M22 42L46 8M42 42L18 8" stroke="currentColor" strokeWidth="5" strokeLinecap="round" /></g>;
    case 'bomb':
      return <g><circle cx="30" cy="38" r="20" fill="#16101f" /><path d="M42 20l8-8" stroke="#d9a441" strokeWidth="4" strokeLinecap="round" /><path d="M54 4l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="#ff6a2b" /><path d="M20 34a12 12 0 0 1 8-8" stroke="#f1e3c6" strokeWidth="3" fill="none" strokeLinecap="round" opacity=".7" /></g>;
    case 'cat_dalla': // دلّة القهوة
      return <><Cat /><g transform="translate(-2 4)"><path d="M26 50h26l-3-14H29z" fill="#d9a441" stroke="#7a5a1a" strokeWidth="1.5" /><path d="M29 36q3-7 10-7t10 7M52 40q8-2 8-9" fill="none" stroke="#d9a441" strokeWidth="3" strokeLinecap="round" /><rect x="35" y="24" width="8" height="6" rx="2" fill="#d9a441" /></g></>;
    case 'cat_ghutra': // غترة وعقال
      return <><Cat /><path d="M10 28C14 6 50 6 54 28 46 22 18 22 10 28z" fill="#f1e3c6" /><path d="M14 22h36M19 16h26" stroke="#c9421f" strokeWidth="1.6" strokeDasharray="3 3" /><ellipse cx="32" cy="23" rx="19" ry="3.4" fill="none" stroke="#16101f" strokeWidth="3.2" /></>;
    case 'cat_pearl': // لؤلؤة
      return <><Cat /><g><path d="M16 46q16 16 32 0z" fill="#d9a441" /><circle cx="32" cy="46" r="7" fill="#f6f1e4" stroke="#b9b09a" strokeWidth="1.2" /><circle cx="29.5" cy="43.5" r="2" fill="#fff" /></g></>;
    case 'cat_ship': // سفينة (بوم)
      return <><Cat /><g><path d="M10 52h44l-6 8H16z" fill="#8a4b25" /><path d="M32 22v30" stroke="#5b3216" strokeWidth="2.4" /><path d="M32 24l18 24H32z" fill="#f1e3c6" /></g></>;
  }
}

/** تلوين الوجه حسب النوع (الألوان من الهوية: ليل الديوانية، سدو، نحاس، فتيل). */
const TONE: Record<string, string> = {
  attack: '#c9421f', skip: '#1f7a74', shuffle: '#7b4fb0', peek: '#2f6fb3', nope: '#b9822a', defuse: '#2f8f4a', bomb: '#ff6a2b',
};

export function CardFace({ type, count, selected, disabled, small, onClick }: {
  type: CardType; count?: number; selected?: boolean; disabled?: boolean; small?: boolean; onClick?: () => void;
}) {
  const tone = TONE[type] ?? '#6d5a3a';
  const cat = isCat(type);
  const cls = `cb-card${selected ? ' sel' : ''}${disabled ? ' dim' : ''}${small ? ' small' : ''}${cat ? ' cat' : ''}`;
  const inner = (
    <>
      <svg viewBox="0 0 64 64" className="art" aria-hidden="true" style={{ color: tone }}><Art type={type} /></svg>
      <span className="nm">{cardName(type)}</span>
      {count && count > 1 ? <span className="ct" aria-label={`${count} بطاقات`}>×{count}</span> : null}
    </>
  );
  if (!onClick) return <span className={cls} data-testid={`card-${type}`} style={{ ['--tone' as string]: tone }}>{inner}</span>;
  return (
    <button type="button" className={cls} data-testid={`card-${type}`} aria-pressed={!!selected} aria-label={`${cardName(type)}${count && count > 1 ? ` (${count})` : ''}`}
      onClick={onClick} disabled={disabled} style={{ ['--tone' as string]: tone }}>{inner}</button>
  );
}

export function CardBack({ count, label }: { count: number; label: string }) {
  return (
    <span className="cb-card back" role="img" aria-label={`${label}: ${count}`} data-testid="deck">
      <svg viewBox="0 0 64 64" className="art" aria-hidden="true"><path d="M32 6l8 14 16 2-12 11 3 16-15-8-15 8 3-16L8 22l16-2z" fill="none" stroke="#d9a441" strokeWidth="3" strokeLinejoin="round" /></svg>
      <span className="nm" data-testid="deck-count">{count}</span>
    </span>
  );
}
