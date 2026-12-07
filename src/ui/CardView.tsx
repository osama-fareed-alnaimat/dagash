/**
 * A playing card drawn with plain CSS (no images): white face with the rank
 * in the corner and a big suit symbol. `card === null` shows the back.
 * When a card turns from null to a value it flips over.
 */
import { motion } from 'framer-motion';
import { isRed, rankLabel, SUIT_SYMBOL } from '../engine/cards';
import type { Card } from '../engine/types';

const SIZES = {
  sm: { w: 30, h: 42, rank: 13, suit: 16 },
  md: { w: 46, h: 64, rank: 17, suit: 24 },
  lg: { w: 62, h: 88, rank: 22, suit: 34 },
} as const;

export type CardSize = keyof typeof SIZES;

interface Props {
  card: Card | null;
  size?: CardSize;
  /** Delay (s) for the deal animation. */
  dealDelay?: number;
  highlight?: boolean;
  dim?: boolean;
  /** Small tilt in degrees (fanned hands). */
  tilt?: number;
}

function Face({ card, size }: { card: Card; size: CardSize }) {
  const s = SIZES[size];
  const color = isRed(card) ? '#c62f2f' : '#16181c';
  return (
    <div className="absolute inset-0 rounded-[6px] bg-white [backface-visibility:hidden]" style={{ color }} dir="ltr">
      <div className="absolute left-1 top-0.5 flex flex-col items-center font-bold leading-none" style={{ fontSize: s.rank }}>
        <span>{rankLabel(card.rank)}</span>
        {size !== 'sm' && <span style={{ fontSize: s.rank * 0.75 }}>{SUIT_SYMBOL[card.suit]}</span>}
      </div>
      <div className="absolute inset-0 flex items-end justify-end p-1 leading-none" style={{ fontSize: s.suit }}>
        {SUIT_SYMBOL[card.suit]}
      </div>
    </div>
  );
}

function Back() {
  return (
    <div className="card-back absolute inset-0 rounded-[6px] [backface-visibility:hidden] [transform:rotateY(180deg)]">
      <div className="absolute inset-[3px] rounded-[4px] border border-white/35" />
    </div>
  );
}

export default function CardView({ card, size = 'md', dealDelay = 0, highlight = false, dim = false, tilt = 0 }: Props) {
  const s = SIZES[size];
  return (
    <motion.div
      className="relative [perspective:600px]"
      style={{ width: s.w, height: s.h }}
      initial={{ y: -60, opacity: 0, rotate: tilt }}
      animate={{ y: 0, opacity: dim ? 0.45 : 1, rotate: tilt }}
      transition={{ delay: dealDelay, duration: 0.35, ease: 'easeOut' }}
    >
      <motion.div
        className={`relative h-full w-full rounded-[6px] shadow-[0_2px_6px_rgba(0,0,0,0.45)] [transform-style:preserve-3d] ${highlight ? 'ring-2 ring-gold' : ''}`}
        initial={false}
        animate={{ rotateY: card ? 0 : 180 }}
        transition={{ duration: 0.5, ease: 'easeInOut' }}
      >
        {card && <Face card={card} size={size} />}
        <Back />
      </motion.div>
    </motion.div>
  );
}
