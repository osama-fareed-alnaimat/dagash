import type { GameConfig } from './types';

/**
 * ===============================================================
 *  DEFAULT RULESET — change these values to change the game.
 *  The host can also edit most of them in the lobby.
 * ===============================================================
 */
export const DEFAULT_CONFIG: GameConfig = {
  minPlayers: 2,
  maxPlayers: 5,
  maxSpectators: 3,
  startingChips: 10_000,
  hostStartingChips: 15_000,
  bankerSelection: 'richest',
  priceBy: 'bankerOffer',
  targetWinPays: 'doubleChips',
  sweepMultiplier: 2,
  baseBet: 100,
  minRank: 10,
  cardsPerPlayer: 4,
  tieRule: 'suit',
  maxRaises: 2,
  raiseMultiplier: 2,
  winMultiplier: 1,
  winTarget: 1_000_000,
  useTimer: false,
  decisionSeconds: 20,
  bankerTimeoutAction: 'pass',
  challengedTimeoutAction: 'fold',
  bankerResponseTimeoutAction: 'fold',
  anteMs: 900,
  dealMs: 1500,
  showdownMs: 3500,
  roundEndMs: 9000,
  autoNextRound: true,
};

/** Allowed ranges for numeric settings (used to validate host edits). */
export const CONFIG_LIMITS: Partial<Record<keyof GameConfig, [number, number]>> = {
  minPlayers: [2, 5],
  maxPlayers: [2, 5],
  maxSpectators: [0, 10],
  startingChips: [100, 10_000_000],
  hostStartingChips: [100, 10_000_000],
  sweepMultiplier: [1, 5],
  minRank: [2, 10],
  winMultiplier: [1, 5],
  winTarget: [0, 1_000_000_000],
  baseBet: [1, 1_000_000],
  cardsPerPlayer: [1, 4],
  maxRaises: [0, 5],
  raiseMultiplier: [2, 4],
  decisionSeconds: [5, 120],
  anteMs: [0, 5000],
  dealMs: [0, 5000],
  showdownMs: [500, 15000],
  roundEndMs: [1000, 60000],
};

const ENUMS: Partial<Record<keyof GameConfig, readonly string[]>> = {
  tieRule: ['suit', 'push'],
  bankerSelection: ['richest', 'rotate'],
  priceBy: ['bankerOffer', 'player', 'banker'],
  targetWinPays: ['doubleChips', 'bet'],
  bankerTimeoutAction: ['pass', 'dagash'],
  challengedTimeoutAction: ['fold', 'accept'],
  bankerResponseTimeoutAction: ['fold', 'accept'],
};

/**
 * Merge a (possibly untrusted) partial config into a valid config.
 * Unknown keys and invalid values are ignored; numbers are clamped.
 */
export function sanitizeConfig(base: GameConfig, patch: unknown): GameConfig {
  const out: GameConfig = { ...base };
  if (!patch || typeof patch !== 'object') return out;
  const rec = out as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (!(key in base)) continue;
    const k = key as keyof GameConfig;
    const current = base[k];
    if (typeof current === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const [lo, hi] = CONFIG_LIMITS[k] ?? [0, Number.MAX_SAFE_INTEGER];
      rec[key] = Math.min(hi, Math.max(lo, Math.round(value)));
    } else if (typeof current === 'boolean') {
      if (typeof value === 'boolean') rec[key] = value;
    } else if (typeof current === 'string') {
      if (typeof value === 'string' && ENUMS[k]?.includes(value)) rec[key] = value;
    }
  }
  if (out.minPlayers > out.maxPlayers) out.minPlayers = out.maxPlayers;
  // Enough cards for everybody: (15 - minRank) ranks x 4 suits.
  const deckSize = (15 - out.minRank) * 4;
  while (out.cardsPerPlayer > 1 && out.cardsPerPlayer * out.maxPlayers > deckSize) out.cardsPerPlayer -= 1;
  while (out.minRank > 2 && out.cardsPerPlayer * out.maxPlayers > (15 - out.minRank) * 4) out.minRank -= 1;
  return out;
}
