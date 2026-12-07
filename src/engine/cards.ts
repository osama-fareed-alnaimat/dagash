import type { Card, Rank, Suit } from './types';

export const SUITS: Suit[] = ['S', 'H', 'D', 'C'];
export const RANKS: Rank[] = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

/** Suit strength for tie-breaks: ♠ > ♥ > ♦ > ♣ */
export const SUIT_STRENGTH: Record<Suit, number> = { S: 4, H: 3, D: 2, C: 1 };

export const SUIT_SYMBOL: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };

export function rankLabel(rank: Rank): string {
  switch (rank) {
    case 14:
      return 'A';
    case 13:
      return 'K';
    case 12:
      return 'Q';
    case 11:
      return 'J';
    default:
      return String(rank);
  }
}

export function cardLabel(card: Card): string {
  return rankLabel(card.rank) + SUIT_SYMBOL[card.suit];
}

export function isRed(card: Card): boolean {
  return card.suit === 'H' || card.suit === 'D';
}

/** A fresh, ordered deck from `minRank` up to Ace (default 10: 10 J Q K A = 20 cards). */
export function createDeck(minRank = 10): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) for (const rank of RANKS) if (rank >= minRank) deck.push({ rank, suit });
  return deck;
}

/** Random number in [0, 1) from the browser's cryptographic RNG. */
export function cryptoRandom(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 0x1_0000_0000;
}

/** Fisher–Yates shuffle. Returns a new array; `rng` defaults to crypto randomness. */
export function shuffle<T>(items: readonly T[], rng: () => number = cryptoRandom): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Compare two single cards.
 * Returns 1 if a wins, -1 if b wins, 0 for a tie.
 * With tieRule 'suit', equal ranks are decided by suit (so two different
 * cards never tie). With 'push', equal ranks are a tie.
 */
export function compareCards(a: Card, b: Card, tieRule: 'suit' | 'push'): number {
  if (a.rank !== b.rank) return a.rank > b.rank ? 1 : -1;
  if (tieRule === 'push') return 0;
  const sa = SUIT_STRENGTH[a.suit];
  const sb = SUIT_STRENGTH[b.suit];
  return sa === sb ? 0 : sa > sb ? 1 : -1;
}

/** The best card of a hand (by rank, then suit). */
export function bestCard(cards: readonly Card[]): Card | null {
  let best: Card | null = null;
  for (const c of cards) if (!best || compareCards(c, best, 'suit') > 0) best = c;
  return best;
}

/** Compare two hands by their best card. 1 = a wins, -1 = b wins, 0 = tie. */
export function compareHands(a: readonly Card[], b: readonly Card[], tieRule: 'suit' | 'push'): number {
  const ba = bestCard(a);
  const bb = bestCard(b);
  if (!ba || !bb) return ba ? 1 : bb ? -1 : 0;
  return compareCards(ba, bb, tieRule);
}

/** Card strength 0..1 within a deck starting at `minRank` (used by bots). */
export function cardStrength(card: Card, minRank = 10): number {
  const steps = (15 - minRank) * 4 - 1;
  return ((card.rank - minRank) * 4 + SUIT_STRENGTH[card.suit] - 1) / steps;
}
