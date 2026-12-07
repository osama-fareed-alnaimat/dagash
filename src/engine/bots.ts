/**
 * Simple bots for the debug simulation. They only see their own view
 * (same information as a human) and use a card-strength threshold plus
 * a bit of randomness. Stronger cards → bigger bets.
 */
import { bestCard, cardStrength } from './cards';
import type { GameAction, GameView } from './types';

/** Pick an amount inside [min, max]: weak hands bet the minimum, strong hands more. */
function sizeBet(range: { min: number; max: number }, strength: number, rng: () => number): number {
  if (strength < 0.6) return range.min;
  const share = Math.min(1, (strength - 0.6) * 1.5 * rng());
  return Math.round(range.min + (range.max - range.min) * share);
}

export function botDecision(view: GameView, rng: () => number = Math.random): GameAction | null {
  const me = view.players.find((p) => p.id === view.you);
  if (!me) return null;
  const a = view.allowed;
  const known = me.cards.filter((c): c is NonNullable<typeof c> => c !== null);
  const best = bestCard(known);
  const strength = best ? cardStrength(best, view.config.minRank) : 0.5;
  const luck = (rng() - 0.5) * 0.25; // a little bluffing

  // Negotiation: accept the price on the table, or counter with a price that fits the hand.
  if (view.duel?.offer && a.accept && a.offer) {
    const want = sizeBet(a.offer, strength + luck, rng);
    const offers = view.duel.offers ?? 1;
    // Close enough, or talking too long → accept (keeps games moving).
    if (offers >= 4 || Math.abs(want - view.duel.bet) <= view.duel.bet * 0.25 || strength + luck > 0.8) return { type: 'ACCEPT' };
    return { type: 'OFFER', amount: want };
  }

  // Banker with a very strong card: sometimes "Dagash all" instead of one-by-one offers.
  if (a.dagashAll && a.offer && strength + luck > 0.85 && rng() < 0.5) {
    return { type: 'DAGASH_ALL', amount: sizeBet(a.dagashAll, strength, rng) };
  }

  // First offer of a duel (stronger hand → higher price).
  if (a.offer) return { type: 'OFFER', amount: sizeBet(a.offer, strength + luck, rng) };

  // Banker: challenge with good cards (and sometimes as a bluff).
  if (a.dagash || a.pass) {
    if (a.dagashAll && strength + luck > 0.85 && rng() < 0.5) {
      return { type: 'DAGASH_ALL', amount: sizeBet(a.dagashAll, strength, rng) };
    }
    if (a.dagash && a.dagashRange && strength + luck > 0.45) {
      return { type: 'DAGASH', targetId: a.dagash, amount: sizeBet(a.dagashRange, strength + luck, rng) };
    }
    return { type: 'PASS', targetId: (a.pass ?? a.dagash)! };
  }

  // Answering a challenge or a raise.
  if (a.accept) {
    const s = strength + luck;
    if (a.raise !== null && s > 0.75) return { type: 'RAISE', amount: sizeBet(a.raise, s, rng) };
    if (s > 0.4) return { type: 'ACCEPT' };
    return { type: 'FOLD' };
  }
  return null;
}
