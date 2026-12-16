import type { Card, SpecialKind } from '../model';
import { SPECIAL } from '../model';

function Icon({ kind }: { kind: SpecialKind }) {
  return (
    <svg viewBox="0 0 48 48" className="icon" aria-hidden="true">
      {kind === 'joker' && (
        <path d="M24 4l6 13 14 2-10 10 3 15-13-7-13 7 3-15L4 19l14-2z" fill="currentColor" />
      )}
      {kind === 'burn' && (
        <path d="M26 3c2 10 13 13 13 26a15 15 0 01-30 0c0-7 4-10 6-14 1 4 3 6 5 7-1-8 2-13 6-19z" fill="currentColor" />
      )}
      {kind === 'shield' && (
        <path d="M24 3l17 6v13c0 11-7 19-17 23C14 41 7 33 7 22V9zm-9 20l7 7 12-13-4-3-8 9-3-3z" fill="currentColor" fillRule="evenodd" />
      )}
      {kind === 'killer' && (
        <>
          <path d="M24 8l5 10 11 2-8 8 2 12-10-6-10 6 2-12-8-8 11-2z" fill="none" stroke="currentColor" strokeWidth="3" />
          <path d="M8 42L40 6" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

export function CardFace({ card }: { card: Card }) {
  if (card.kind === 'number') {
    return (
      <span className="card number">
        <span className="pip top">{card.value}</span>
        <span className="value">{card.value}</span>
        <span className="pip bottom">{card.value}</span>
      </span>
    );
  }
  return (
    <span className={`card special ${card.kind}`}>
      <Icon kind={card.kind} />
      <span className="label">{SPECIAL[card.kind].name}</span>
      <span className="code" lang="en">{SPECIAL[card.kind].code}</span>
    </span>
  );
}

export function CardBack() {
  return (
    <span className="card back" aria-hidden="true">
      <svg width="100%" height="100%"><rect width="100%" height="100%" fill="url(#sadu)" /></svg>
    </span>
  );
}
