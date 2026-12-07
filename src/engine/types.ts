/**
 * Core types for the Dagash rules engine.
 * Everything here is plain data (JSON-serialisable) so the host can save the
 * whole game to localStorage and send views over the network.
 */

/** ♠ Spades, ♥ Hearts, ♦ Diamonds, ♣ Clubs */
export type Suit = 'S' | 'H' | 'D' | 'C';

/** 2..10, 11 = J, 12 = Q, 13 = K, 14 = A */
export type Rank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;

export interface Card {
  rank: Rank;
  suit: Suit;
}

export type Phase =
  | 'LOBBY'
  | 'ANTE'
  | 'DEAL'
  | 'DAGASH'
  | 'RESPONSE'
  | 'SHOWDOWN'
  | 'ROUND_END'
  | 'GAME_OVER';

/** What happens when the banker / challenged player runs out of time. */
export type BankerTimeoutAction = 'pass' | 'dagash';
export type ResponseTimeoutAction = 'fold' | 'accept';

/**
 * ALL rule settings live here. The host can edit them in the lobby.
 * Default values are in DEFAULT_CONFIG (src/engine/config.ts).
 */
export interface GameConfig {
  /** Minimum players needed to start. */
  minPlayers: number;
  /** Maximum seated players (table size). */
  maxPlayers: number;
  /** Extra spectators allowed (people without a seat). */
  maxSpectators: number;
  /** Chips each player starts with. */
  startingChips: number;
  /** Chips the host (session leader, first banker) starts with. */
  hostStartingChips: number;
  /** 'richest' = the player with the most chips is the banker each round; 'rotate' = clockwise. */
  bankerSelection: 'richest' | 'rotate';
  /** In a "Dagash all", a player who beats the banker: 'doubleChips' = all their chips x2; 'bet' = wins the bet x winMultiplier. */
  targetWinPays: 'doubleChips' | 'bet';
  /**
   * The banker "bought" every player of the round and beat them all (one by one, or in
   * a "Dagash all" where everyone accepted): the banker's remaining chips are multiplied
   * by this (1 = off).
   */
  sweepMultiplier: number;
  /** Ante each non-banker pays every round (also the starting duel bet). */
  baseBet: number;
  /**
   * Who names the price of each duel:
   * 'bankerOffer' = the banker offers each player a price; they counter-offer until one accepts, then cards are shown;
   * 'player' = the same negotiation, but the player makes the first offer;
   * 'banker' = the banker names the price (Dagash / Pass) and the player accepts, raises or folds.
   */
  priceBy: 'bankerOffer' | 'player' | 'banker';
  /** Lowest card rank in the deck (10 = only 10 J Q K A, 20 cards; 2 = full 52-card deck). */
  minRank: number;
  /** Cards dealt to each player every round (the best card counts). 1–4. */
  cardsPerPlayer: number;
  /** 'suit' = equal ranks are decided by suit ♠>♥>♦>♣; 'push' = equal ranks return the bet. */
  tieRule: 'suit' | 'push';
  /** Maximum number of raises in one duel (both sides together). */
  maxRaises: number;
  /** A raise must be at least the current bet times this number. */
  raiseMultiplier: number;
  /**
   * Showdown winnings multiplier. 2 = the winner gains TWICE the bet while the
   * loser pays the bet once (the "house" adds the rest), so chips grow over time.
   */
  winMultiplier: number;
  /** A player who reaches this many chips at the end of a round wins. 0 = off. */
  winTarget: number;
  /**
   * false = no decision timer: players can think as long as they like.
   * A DISCONNECTED player is still auto-played after decisionSeconds so one
   * lost connection cannot freeze the game.
   */
  useTimer: boolean;
  /** Seconds a player has for each decision (when useTimer is on, or when disconnected). */
  decisionSeconds: number;
  /** Banker runs out of time choosing Dagash/Pass. */
  bankerTimeoutAction: BankerTimeoutAction;
  /** Challenged player runs out of time. */
  challengedTimeoutAction: ResponseTimeoutAction;
  /** Banker runs out of time after being raised. */
  bankerResponseTimeoutAction: ResponseTimeoutAction;
  /** Pause after antes are collected (ms). */
  anteMs: number;
  /** Pause for the deal animation (ms). */
  dealMs: number;
  /** How long a showdown stays on screen (ms). */
  showdownMs: number;
  /** How long the round summary stays on screen before the next round (ms). */
  roundEndMs: number;
  /** Start the next round automatically after roundEndMs. */
  autoNextRound: boolean;
}

/** player = playing; waiting = seated, joins next round; spectator = watching */
export type Role = 'player' | 'waiting' | 'spectator';

export type PlayerStatus =
  | 'idle'
  | 'thinking'
  | 'challenged'
  | 'passed'
  | 'folded'
  | 'won'
  | 'lost'
  | 'push'
  | 'waiting'
  | 'spectator';

export interface Player {
  id: string;
  name: string;
  /** Avatar colour index. */
  color: number;
  /** Seat 0..maxPlayers-1 (clockwise), or null for a seat-less spectator. */
  seat: number | null;
  chips: number;
  /** Ante currently on the table for this round. */
  ante: number;
  cards: Card[];
  ready: boolean;
  connected: boolean;
  isBot: boolean;
  role: Role;
  /** True once the player lost all chips. */
  eliminated: boolean;
  /** Round in which the player was eliminated (for the final ranking). */
  eliminatedRound: number | null;
  /** Dealt into the current round. */
  inRound: boolean;
  /** Cards shown to everybody (after this player's showdown). */
  revealed: boolean;
  status: PlayerStatus;
}

export interface Duel {
  targetId: string;
  /** Current bet. */
  bet: number;
  /** Bet before the latest raise (what a folding player pays after a raise). */
  prevBet: number;
  raises: number;
  /** Who must answer now. */
  awaiting: 'banker' | 'target';
  /** Maximum possible bet (all-in cap). */
  cap: number;
  /**
   * true = negotiation duel: the player offered a price; the side that must answer
   * either accepts it (the banker's "Dagash" / the player's approval → cards are shown)
   * or makes a counter-offer. It never ends without a winner.
   */
  offer?: boolean;
  /** Number of offers made so far in this negotiation. */
  offers?: number;
}

export type DuelOutcome =
  | 'pass'
  | 'fold'
  | 'bankerFold'
  | 'bankerWin'
  | 'targetWin'
  | 'push';

/** "Dagash all": the banker challenged every player at once with one price. */
export interface GroupDuel {
  bet: number;
  targets: string[];
  /** Index of the player answering now. */
  index: number;
  accepted: string[];
  /** Set after the group showdown. */
  bankerWonAll: boolean | null;
}

export interface DuelResult {
  targetId: string;
  outcome: DuelOutcome;
  /** Chips the TARGET won (negative = lost to the banker). */
  amount: number;
  bet: number;
}

export interface LogEntry {
  id: number;
  /** i18n key, e.g. "log.dagash" */
  key: string;
  params: Record<string, string | number>;
}

export interface GameState {
  phase: Phase;
  config: GameConfig;
  players: Player[];
  hostId: string;
  bankerId: string | null;
  round: number;
  deck: Card[];
  /** Non-banker players, clockwise from the banker, for this round. */
  queue: string[];
  queueIndex: number;
  duel: Duel | null;
  /** "Dagash all" in progress (null for normal one-by-one duels). */
  group: GroupDuel | null;
  /** The last showdown (for the reveal animation). */
  showdown: { targetId: string; winner: 'banker' | 'target' | 'push' } | null;
  /** Timestamp (host clock) when the current phase/decision times out. */
  deadline: number | null;
  /** Player whose decision the deadline belongs to (null for automatic phases). */
  timerFor: string | null;
  timerTotal: number;
  results: DuelResult[];
  roundStartChips: Record<string, number>;
  log: LogEntry[];
  logSeq: number;
  ranking: string[] | null;
  /** Increases on every change. */
  rev: number;
}

export type GameAction =
  | { type: 'READY'; ready: boolean }
  | { type: 'START' }
  | { type: 'SET_CONFIG'; config: Partial<GameConfig> }
  | { type: 'KICK'; targetId: string }
  | { type: 'DAGASH'; targetId: string; amount?: number }
  | { type: 'PASS'; targetId: string }
  | { type: 'DAGASH_ALL'; amount?: number }
  | { type: 'OFFER'; amount?: number }
  | { type: 'ACCEPT' }
  | { type: 'RAISE'; amount?: number }
  | { type: 'FOLD' }
  | { type: 'NEXT_ROUND' }
  | { type: 'END_GAME' }
  | { type: 'NEW_GAME' };

export interface ActionResult {
  state: GameState;
  /** i18n key of the error when the action was rejected. */
  error?: string;
}

/** Actions the viewer may take right now (drives the action buttons). */
export interface AllowedActions {
  ready: boolean;
  start: boolean;
  editConfig: boolean;
  kick: string[];
  dagash: string | null;
  /** Allowed bet range when the banker dagashes. */
  dagashRange: { min: number; max: number } | null;
  /** Allowed price range when it is the viewer's turn to offer a price to the banker, or null. */
  offer: { min: number; max: number } | null;
  /** Allowed bet when the banker dagashes everybody at once, or null. */
  dagashAll: { min: number; max: number } | null;
  pass: string | null;
  accept: boolean;
  /** Allowed new bet if the viewer raises, or null when raising is not allowed. */
  raise: { min: number; max: number } | null;
  fold: boolean;
  /** Chips the viewer pays when folding. */
  foldCost: number;
  nextRound: boolean;
  endGame: boolean;
  newGame: boolean;
}

/** A player as seen by one viewer: hidden cards are null. */
export interface PublicPlayer extends Omit<Player, 'cards'> {
  cards: (Card | null)[];
}

/** Personalised view the host sends to each player. Never contains the deck. */
export interface GameView {
  you: string;
  phase: Phase;
  round: number;
  config: GameConfig;
  hostId: string;
  bankerId: string | null;
  players: PublicPlayer[];
  currentTargetId: string | null;
  duel: Duel | null;
  group: GroupDuel | null;
  showdown: GameState['showdown'];
  results: DuelResult[];
  roundStartChips: Record<string, number>;
  log: LogEntry[];
  ranking: string[] | null;
  /** Decision timer, relative so clock differences between devices don't matter. */
  timer: { playerId: string | null; remainingMs: number; totalMs: number } | null;
  allowed: AllowedActions;
  rev: number;
}
