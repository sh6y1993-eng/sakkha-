import type { Slot } from '../model';
import { CardFace } from './Card';

export interface Fx { key: number; player: string; slot: number; kind: 'cover' | 'joker' | 'burned' | 'killer' | 'penalty' | 'shield'; ghost?: Slot; amount?: number }

export function Board({ cards, fx, targets, onPick, owner }: {
  cards: Slot[]; fx: Fx[]; targets: number[]; onPick?: (slot: number) => void; owner: string;
}) {
  return (
    <div className="board" role="group" aria-label={`لوحة ${owner}`}>
      {cards.map((card, i) => {
        const active = targets.includes(i);
        const effects = fx.filter((f) => f.slot === i);
        const entering = effects.some((f) => f.kind === 'cover' || f.kind === 'joker');
        return (
          <button
            key={i} type="button"
            className={`slot${card ? ' covered' : ''}${active ? ' target' : ''}${entering ? ' entering' : ''}`}
            disabled={!active}
            data-slot={i + 1}
            aria-label={`خانة ${i + 1}${card ? (card.kind === 'joker' ? '، مغطاة بالجوكر' : '، مغطاة') : '، فارغة'}`}
            onClick={() => onPick?.(i)}
          >
            <span className="ghost-number">{i + 1}</span>
            {card && <CardFace card={card} />}
            {effects.map((f) => (
              <span key={f.key} className={`fx ${f.kind}`} aria-hidden="true">
                {f.ghost && <CardFace card={f.ghost} />}
                {f.amount !== undefined && <b>−{f.amount} د.ك</b>}
              </span>
            ))}
          </button>
        );
      })}
    </div>
  );
}
