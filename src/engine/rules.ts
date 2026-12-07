/**
 * Dagash rules engine — pure functions, no network, no UI.
 *
 * State machine:
 *   LOBBY → ANTE → DEAL → DAGASH ⇄ RESPONSE → SHOWDOWN → … → ROUND_END → ANTE … → GAME_OVER
 *
 * Every function takes a state and returns a NEW state (the input is never
 * mutated), so the host can safely keep history, save and diff it.
 *
 * Chip accounting in a round:
 *   - ANTE: each non-banker moves `baseBet` (or all they have) from chips to `ante`.
 *   - PASS: the ante goes back to the player.
 *   - DAGASH: a duel starts with bet = ante (capped by what the banker owns).
 *   - Duel settles: the ante is returned first, then `amount` chips move
 *     between the target and the banker.
 */
import { DEFAULT_CONFIG, sanitizeConfig } from './config';
import { compareHands, createDeck, cryptoRandom, shuffle } from './cards';
import type {
  ActionResult,
  AllowedActions,
  Duel,
  DuelOutcome,
  GameAction,
  GameConfig,
  GameState,
  GameView,
  Player,
  PublicPlayer,
} from './types';

export type Rng = () => number;

const MAX_LOG = 60;
const MAX_NAME = 16;
const AVATAR_COLORS = 8;

// ---------------------------------------------------------------- helpers

/** Deep copy so callers' state is never mutated. */
function clone(s: GameState): GameState {
  return structuredClone(s);
}

export function cleanName(name: unknown): string {
  const s = typeof name === 'string' ? name : '';
  // eslint-disable-next-line no-control-regex
  const cleaned = s.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, MAX_NAME);
  return cleaned || 'Player';
}

export function getPlayer(s: GameState, id: string | null | undefined): Player | undefined {
  return id ? s.players.find((p) => p.id === id) : undefined;
}

/** Seated players ordered clockwise by seat. */
export function seatedPlayers(s: GameState): Player[] {
  return s.players.filter((p) => p.seat !== null).sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0));
}

/** Players dealt into the current round, clockwise. */
export function roundPlayers(s: GameState): Player[] {
  return seatedPlayers(s).filter((p) => p.inRound);
}

function log(s: GameState, key: string, params: Record<string, string | number> = {}): void {
  s.logSeq += 1;
  s.log.push({ id: s.logSeq, key, params });
  if (s.log.length > MAX_LOG) s.log.splice(0, s.log.length - MAX_LOG);
}

function nameOf(s: GameState, id: string | null): string {
  return getPlayer(s, id)?.name ?? '?';
}

function freeSeat(s: GameState): number | null {
  const taken = new Set(s.players.map((p) => p.seat).filter((x) => x !== null));
  for (let i = 0; i < s.config.maxPlayers; i++) if (!taken.has(i)) return i;
  return null;
}

function freeColor(s: GameState): number {
  const used = new Set(s.players.map((p) => p.color));
  for (let i = 0; i < AVATAR_COLORS; i++) if (!used.has(i)) return i;
  return s.players.length % AVATAR_COLORS;
}

/** Starting chips: the host (session leader) gets hostStartingChips, everyone else startingChips. */
function startChipsFor(s: GameState, p: Player): number {
  return p.id === s.hostId ? s.config.hostStartingChips : s.config.startingChips;
}

function bump(s: GameState): GameState {
  s.rev += 1;
  return s;
}

function newPlayer(s: GameState, id: string, name: string, isBot: boolean): Player {
  return {
    id,
    name: cleanName(name),
    color: freeColor(s),
    seat: null,
    chips: s.config.startingChips,
    ante: 0,
    cards: [],
    ready: isBot,
    connected: true,
    isBot,
    role: 'player',
    eliminated: false,
    eliminatedRound: null,
    inRound: false,
    revealed: false,
    status: 'idle',
  };
}

// ---------------------------------------------------------------- room management

/** A brand new game in the LOBBY phase, with the host seated. */
export function createGame(hostId: string, hostName: string, config: GameConfig = DEFAULT_CONFIG): GameState {
  const s: GameState = {
    phase: 'LOBBY',
    config: { ...config },
    players: [],
    hostId,
    bankerId: null,
    round: 0,
    deck: [],
    queue: [],
    queueIndex: 0,
    duel: null,
    group: null,
    showdown: null,
    deadline: null,
    timerFor: null,
    timerTotal: 0,
    results: [],
    roundStartChips: {},
    log: [],
    logSeq: 0,
    ranking: null,
    rev: 0,
  };
  const host = newPlayer(s, hostId, hostName, false);
  host.seat = 0;
  host.ready = true;
  host.chips = s.config.hostStartingChips;
  s.players.push(host);
  return s;
}

export type JoinError = 'full' | 'kicked';

/**
 * Add a player (or reconnect an existing one with the same id).
 * - In the lobby: takes a free seat, or fails with 'full'.
 * - During a game: takes a free seat as 'waiting' (plays from next round),
 *   otherwise becomes a seat-less spectator (or 'full' if too many).
 */
export function addPlayer(
  state: GameState,
  id: string,
  name: string,
  isBot = false,
): { state: GameState; error?: JoinError; reconnected?: boolean } {
  const existing = getPlayer(state, id);
  if (existing) {
    const s = clone(state);
    const p = getPlayer(s, id)!;
    p.connected = true;
    if (name) p.name = cleanName(name);
    return { state: bump(s), reconnected: true };
  }
  const s = clone(state);
  const p = newPlayer(s, id, name, isBot);
  const seat = freeSeat(s);
  if (s.phase === 'LOBBY') {
    if (seat === null) return { state, error: 'full' };
    p.seat = seat;
  } else {
    if (seat !== null) {
      p.seat = seat;
      p.role = 'waiting';
      p.status = 'waiting';
    } else {
      const spectators = s.players.filter((x) => x.seat === null).length;
      if (spectators >= s.config.maxSpectators) return { state, error: 'full' };
      p.role = 'spectator';
      p.status = 'spectator';
    }
    if (s.phase === 'GAME_OVER') {
      p.role = p.seat === null ? 'spectator' : 'player';
      p.status = p.seat === null ? 'spectator' : 'idle';
    }
  }
  s.players.push(p);
  log(s, 'log.joined', { a: p.name });
  return { state: bump(s) };
}

/** Remove a player completely (lobby leave / kick). Mid-round players are kept. */
export function removePlayer(state: GameState, id: string): GameState {
  const p = getPlayer(state, id);
  if (!p || id === state.hostId) return state;
  if (p.inRound && isRoundRunning(state)) return state;
  const s = clone(state);
  s.players = s.players.filter((x) => x.id !== id);
  if (s.bankerId === id) s.bankerId = null;
  log(s, 'log.left', { a: p.name });
  return bump(s);
}

export function setConnected(state: GameState, id: string, connected: boolean): GameState {
  const p = getPlayer(state, id);
  if (!p || p.connected === connected) return state;
  const s = clone(state);
  getPlayer(s, id)!.connected = connected;
  log(s, connected ? 'log.reconnected' : 'log.disconnected', { a: p.name });
  return bump(s);
}

export function isRoundRunning(s: GameState): boolean {
  return s.phase !== 'LOBBY' && s.phase !== 'GAME_OVER' && s.phase !== 'ROUND_END';
}

// ---------------------------------------------------------------- round flow

/**
 * Who is the next banker?
 * - 'richest': the player with the most chips (a tie keeps the current banker,
 *   otherwise the first tied player clockwise).
 * - 'rotate': the next player with chips, clockwise.
 */
export function nextBankerId(s: GameState, prevBankerId: string | null): string | null {
  const candidates = seatedPlayers(s).filter((p) => p.role === 'player' && p.chips > 0);
  if (candidates.length === 0) return null;
  const prev = getPlayer(s, prevBankerId);
  if (s.config.bankerSelection === 'richest') {
    const top = Math.max(...candidates.map((p) => p.chips));
    const richest = candidates.filter((p) => p.chips === top);
    if (prev && richest.some((p) => p.id === prev.id)) return prev.id;
    const after = prev && prev.seat !== null ? richest.find((p) => (p.seat ?? 0) > (prev.seat ?? 0)) : undefined;
    return (after ?? richest[0]).id;
  }
  if (!prev || prev.seat === null) return candidates[0].id;
  const after = candidates.find((p) => (p.seat ?? 0) > (prev.seat ?? 0));
  return (after ?? candidates[0]).id;
}

/** Players who still can play (seated, with chips, playing or about to). */
function alivePlayers(s: GameState): Player[] {
  return seatedPlayers(s).filter((p) => (p.role === 'player' || p.role === 'waiting') && p.chips > 0);
}

function gameOver(s: GameState): void {
  s.phase = 'GAME_OVER';
  s.deadline = null;
  s.timerFor = null;
  s.duel = null;
  for (const p of s.players) {
    if (p.inRound) p.revealed = true;
  }
  const ranked = s.players
    .filter((p) => p.seat !== null && (p.role === 'player' || p.eliminated))
    .sort((a, b) => b.chips - a.chips || (b.eliminatedRound ?? Infinity) - (a.eliminatedRound ?? Infinity));
  s.ranking = ranked.map((p) => p.id);
  log(s, 'log.gameOver', { a: ranked[0]?.name ?? '?' });
}

/**
 * Start a new round: seat waiting players, rotate the banker,
 * collect antes and shuffle a new deck. Enters the ANTE phase.
 */
export function startRound(state: GameState, now: number, rng: Rng = cryptoRandom, rotate = true): GameState {
  const s = clone(state);
  const cfg = s.config;

  // Seat-less spectators (never eliminated) take free seats.
  for (const p of s.players) {
    if (p.seat === null && !p.eliminated) {
      const seat = freeSeat(s);
      if (seat === null) break;
      p.seat = seat;
      p.role = 'waiting';
      p.chips = cfg.startingChips;
    }
  }
  // Waiting players join this round.
  for (const p of s.players) {
    if (p.role === 'waiting' && p.seat !== null) p.role = 'player';
  }
  // Reset per-round fields.
  for (const p of s.players) {
    p.cards = [];
    p.ante = 0;
    p.inRound = p.role === 'player' && p.seat !== null && p.chips > 0;
    p.revealed = false;
    p.status = p.inRound ? 'idle' : p.role === 'waiting' ? 'waiting' : 'spectator';
  }
  const players = roundPlayers(s);
  if (players.length < 2) {
    gameOver(s);
    return bump(s);
  }
  // Banker: rotate clockwise (or keep the chosen one for the first round).
  const current = getPlayer(s, s.bankerId);
  if (rotate || !current || !current.inRound) {
    s.bankerId = rotate ? nextBankerId(s, s.bankerId) : players[0].id;
  }
  const banker = getPlayer(s, s.bankerId)!;

  s.round += 1;
  s.results = [];
  s.duel = null;
  s.group = null;
  s.showdown = null;
  s.roundStartChips = Object.fromEntries(s.players.map((p) => [p.id, p.chips]));
  s.deck = shuffle(createDeck(cfg.minRank), rng);

  // Queue: everyone except the banker, clockwise starting after the banker.
  const bankerIdx = players.findIndex((p) => p.id === banker.id);
  s.queue = [];
  for (let i = 1; i < players.length; i++) s.queue.push(players[(bankerIdx + i) % players.length].id);
  s.queueIndex = 0;

  // Antes.
  for (const id of s.queue) {
    const p = getPlayer(s, id)!;
    const ante = Math.min(cfg.baseBet, p.chips);
    p.chips -= ante;
    p.ante = ante;
  }
  log(s, 'log.round', { n: s.round, a: banker.name });

  s.phase = 'ANTE';
  s.deadline = now + cfg.anteMs;
  s.timerFor = null;
  s.timerTotal = cfg.anteMs;
  return bump(s);
}

/** Deal cards (one at a time, clockwise from the player after the banker). */
function deal(s: GameState, now: number): void {
  const order = [...s.queue, s.bankerId!];
  for (let i = 0; i < s.config.cardsPerPlayer; i++) {
    for (const id of order) {
      const card = s.deck.pop();
      if (card) getPlayer(s, id)!.cards.push(card);
    }
  }
  s.phase = 'DEAL';
  s.deadline = now + s.config.dealMs;
  s.timerFor = null;
  s.timerTotal = s.config.dealMs;
}

/** Negotiation modes: a price is offered and countered until one side accepts. */
function isNegotiation(s: GameState): boolean {
  return s.config.priceBy !== 'banker';
}

/** Who makes the first offer of a duel: the banker ('bankerOffer') or the player ('player'). */
function openerId(s: GameState): string | undefined {
  return s.config.priceBy === 'player' ? s.queue[s.queueIndex] : (s.bankerId ?? undefined);
}

function currentTarget(s: GameState): Player | undefined {
  return getPlayer(s, s.queue[s.queueIndex]);
}

/** Move to the next player in the queue, or end the round. */
function nextTarget(s: GameState, now: number): void {
  s.duel = null;
  const banker = getPlayer(s, s.bankerId)!;
  while (s.queueIndex < s.queue.length) {
    const target = currentTarget(s)!;
    if (banker.chips <= 0) {
      // A banker with no chips cannot challenge: everybody else gets a pass.
      doPass(s, target);
      log(s, 'log.autoPass', { a: banker.name, b: target.name });
      s.queueIndex += 1;
      continue;
    }
    s.phase = 'DAGASH';
    if (s.config.priceBy === 'player') {
      // The player names a price for the banker.
      banker.status = 'idle';
      target.status = 'thinking';
      startTimer(s, target.id, now);
    } else if (s.config.priceBy === 'bankerOffer') {
      // The banker offers this player a price.
      banker.status = 'thinking';
      target.status = 'challenged';
      startTimer(s, banker.id, now);
    } else {
      banker.status = 'thinking';
      target.status = 'challenged';
      startTimer(s, banker.id, now);
    }
    return;
  }
  finishRound(s, now);
}

function startTimer(s: GameState, playerId: string, now: number): void {
  const ms = s.config.decisionSeconds * 1000;
  s.timerFor = playerId;
  s.deadline = now + ms;
  s.timerTotal = ms;
}

function doPass(s: GameState, target: Player): void {
  target.chips += target.ante;
  target.ante = 0;
  target.status = 'passed';
  s.results.push({ targetId: target.id, outcome: 'pass', amount: 0, bet: 0 });
}

/**
 * Return the ante, then settle the duel. `targetGain` > 0: the banker pays the
 * target; < 0: the target pays the banker. The loser pays the amount once; the
 * winner receives it times `multiplier` (the extra comes from the "house").
 */
function settle(s: GameState, target: Player, outcome: DuelOutcome, targetGain: number, bet: number, multiplier = 1): void {
  const banker = getPlayer(s, s.bankerId)!;
  target.chips += target.ante;
  target.ante = 0;
  let delta = 0;
  if (targetGain > 0) {
    // Never take more than a player owns (all-in protection).
    const paid = Math.min(targetGain, banker.chips);
    banker.chips -= paid;
    delta = paid * multiplier;
    target.chips += delta;
  } else if (targetGain < 0) {
    const paid = Math.min(-targetGain, target.chips);
    target.chips -= paid;
    banker.chips += paid * multiplier;
    delta = -paid;
  }
  s.results.push({ targetId: target.id, outcome, amount: delta, bet });
}

/** Max bet of a duel: neither side can bet more than they own. */
export function duelCap(s: GameState, targetId: string): number {
  const t = getPlayer(s, targetId)!;
  const b = getPlayer(s, s.bankerId)!;
  return Math.max(0, Math.min(t.chips + t.ante, b.chips));
}

/**
 * The player beat the banker with 'doubleChips': the banker loses the bet and
 * ALL the player's chips are doubled (the extra comes from the "house").
 */
function settleDoubleChips(s: GameState, target: Player, bet: number): void {
  const banker = getPlayer(s, s.bankerId)!;
  target.chips += target.ante;
  target.ante = 0;
  banker.chips -= Math.min(bet, banker.chips);
  const before = target.chips;
  target.chips = before * 2;
  s.results.push({ targetId: target.id, outcome: 'targetWin', amount: target.chips - before, bet });
}

/**
 * Compare cards of one player against the banker and pay out. Returns the winner.
 * A normal duel pays the agreed price (x winMultiplier, default 1). Only in a
 * "Dagash all" (inGroup) does a player who beats the banker double all their chips.
 */
function resolveDuel(s: GameState, target: Player, bet: number, inGroup = false): 'banker' | 'target' | 'push' {
  const banker = getPlayer(s, s.bankerId)!;
  const cmp = compareHands(target.cards, banker.cards, s.config.tieRule);
  target.revealed = true;
  if (cmp > 0) {
    if (inGroup && s.config.targetWinPays === 'doubleChips') {
      settleDoubleChips(s, target, bet);
      log(s, 'log.doubled', { a: target.name, b: banker.name, n: target.chips });
    } else {
      settle(s, target, 'targetWin', bet, bet, s.config.winMultiplier);
      log(s, 'log.win', { a: target.name, b: banker.name, n: s.results.at(-1)!.amount });
    }
    target.status = 'won';
    return 'target';
  }
  if (cmp < 0) {
    settle(s, target, 'bankerWin', -bet, bet, s.config.winMultiplier);
    target.status = 'lost';
    log(s, 'log.win', { a: banker.name, b: target.name, n: -s.results.at(-1)!.amount * s.config.winMultiplier });
    return 'banker';
  }
  settle(s, target, 'push', 0, bet);
  target.status = 'push';
  log(s, 'log.push', { a: target.name, b: banker.name });
  return 'push';
}

function showdown(s: GameState, now: number): void {
  const duel = s.duel!;
  const target = getPlayer(s, duel.targetId)!;
  const banker = getPlayer(s, s.bankerId)!;
  s.showdown = { targetId: target.id, winner: resolveDuel(s, target, duel.bet) };
  banker.status = 'idle';
  s.phase = 'SHOWDOWN';
  s.deadline = now + s.config.showdownMs;
  s.timerFor = null;
  s.timerTotal = s.config.showdownMs;
}

/** "Dagash all": ask the next player in the group to Accept or Fold. */
function startGroupTurn(s: GameState, now: number): void {
  const g = s.group!;
  const target = getPlayer(s, g.targets[g.index])!;
  const cap = duelCap(s, target.id);
  const ante = Math.min(target.ante, cap);
  // raises = maxRaises: no raising in a "Dagash all", only Accept or Fold.
  s.duel = { targetId: target.id, bet: Math.max(ante, Math.min(g.bet, cap)), prevBet: ante, raises: s.config.maxRaises, awaiting: 'target', cap };
  target.status = 'thinking';
  s.phase = 'RESPONSE';
  startTimer(s, target.id, now);
}

/** Next player of the "Dagash all", or the group showdown when everybody answered. */
function advanceGroup(s: GameState, now: number): void {
  const g = s.group!;
  g.index += 1;
  if (g.index < g.targets.length) {
    startGroupTurn(s, now);
    return;
  }
  s.duel = null;
  const banker = getPlayer(s, s.bankerId)!;
  if (g.accepted.length === 0) {
    g.bankerWonAll = false;
    s.queueIndex = s.queue.length;
    nextTarget(s, now);
    return;
  }
  // Everybody who accepted shows their card against the banker.
  let wonAll = g.accepted.length === g.targets.length;
  for (const id of g.accepted) {
    const target = getPlayer(s, id)!;
    const bet = Math.max(Math.min(target.ante, duelCap(s, id)), Math.min(g.bet, duelCap(s, id)));
    if (resolveDuel(s, target, bet, true) !== 'banker') wonAll = false;
  }
  // The banker bought everybody: their chips are multiplied.
  if (wonAll && s.config.sweepMultiplier > 1) {
    banker.chips *= s.config.sweepMultiplier;
    log(s, 'log.sweep', { a: banker.name, n: banker.chips });
  }
  g.bankerWonAll = wonAll;
  banker.status = 'idle';
  s.showdown = { targetId: g.accepted[0], winner: wonAll ? 'banker' : 'target' };
  s.queueIndex = s.queue.length - 1; // the SHOWDOWN tick moves past the last player
  s.phase = 'SHOWDOWN';
  s.deadline = now + s.config.showdownMs + 1000;
  s.timerFor = null;
  s.timerTotal = s.config.showdownMs + 1000;
}

/** All duels done: show the summary, eliminate broke players, maybe end the game. */
function finishRound(s: GameState, now: number): void {
  s.duel = null;
  // One-by-one round: the banker dealt with every player and beat them all → chips multiplied.
  // (A "Dagash all" already applied its own bonus at its showdown.)
  const banker = getPlayer(s, s.bankerId);
  if (
    banker &&
    !s.group &&
    s.config.sweepMultiplier > 1 &&
    s.queue.length > 0 &&
    s.queue.every((id) => s.results.some((r) => r.targetId === id && r.outcome === 'bankerWin'))
  ) {
    banker.chips *= s.config.sweepMultiplier;
    log(s, 'log.sweep', { a: banker.name, n: banker.chips });
  }
  for (const p of s.players) {
    if (p.inRound) p.revealed = true;
    if (p.inRound && p.chips <= 0 && p.role === 'player') {
      p.role = 'spectator';
      p.eliminated = true;
      p.eliminatedRound = s.round;
      p.status = 'spectator';
      log(s, 'log.eliminated', { a: p.name });
    }
  }
  if (banker && banker.status === 'thinking') banker.status = 'idle';
  // Somebody reached the chip target, or only one player still has chips.
  const target = s.config.winTarget;
  if (alivePlayers(s).length <= 1 || (target > 0 && s.players.some((p) => p.chips >= target))) {
    gameOver(s);
    return;
  }
  s.phase = 'ROUND_END';
  s.timerFor = null;
  s.deadline = s.config.autoNextRound ? now + s.config.roundEndMs : null;
  s.timerTotal = s.config.roundEndMs;
}

// ---------------------------------------------------------------- actions

function fail(state: GameState, error: string): ActionResult {
  return { state, error };
}

/**
 * Apply an action from `playerId`. Invalid actions are rejected with an
 * error key and the original state is returned unchanged.
 */
export function applyAction(
  state: GameState,
  playerId: string,
  action: GameAction,
  now: number,
  rng: Rng = cryptoRandom,
): ActionResult {
  const me = getPlayer(state, playerId);
  if (!me) return fail(state, 'err.notInRoom');
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') return fail(state, 'err.invalid');
  const isHost = playerId === state.hostId;

  switch (action.type) {
    case 'READY': {
      if (state.phase !== 'LOBBY' || me.seat === null) return fail(state, 'err.phase');
      const s = clone(state);
      getPlayer(s, playerId)!.ready = !!action.ready;
      return { state: bump(s) };
    }

    case 'SET_CONFIG': {
      if (!isHost) return fail(state, 'err.notHost');
      if (state.phase !== 'LOBBY') return fail(state, 'err.phase');
      const s = clone(state);
      const prevStart = [s.config.startingChips, s.config.hostStartingChips].join();
      s.config = sanitizeConfig(s.config, action.config);
      // Table smaller than the people seated? Keep the current size.
      const seatedCount = seatedPlayers(s).length;
      const maxSeat = Math.max(...seatedPlayers(s).map((p) => p.seat ?? 0));
      if (s.config.maxPlayers < seatedCount || s.config.maxPlayers <= maxSeat) {
        s.config.maxPlayers = Math.max(seatedCount, maxSeat + 1);
      }
      if ([s.config.startingChips, s.config.hostStartingChips].join() !== prevStart) for (const p of s.players) p.chips = startChipsFor(s, p);
      return { state: bump(s) };
    }

    case 'KICK': {
      if (!isHost) return fail(state, 'err.notHost');
      const target = getPlayer(state, action.targetId);
      if (!target || target.id === state.hostId) return fail(state, 'err.invalid');
      if (target.inRound && isRoundRunning(state)) return fail(state, 'err.phase');
      return { state: removePlayer(state, target.id) };
    }

    case 'START': {
      if (!isHost) return fail(state, 'err.notHost');
      if (state.phase !== 'LOBBY') return fail(state, 'err.phase');
      const ready = seatedPlayers(state).filter((p) => p.ready);
      if (ready.length < state.config.minPlayers) return fail(state, 'err.notEnough');
      const s = clone(state);
      for (const p of s.players) {
        p.chips = startChipsFor(s, p);
        p.eliminated = false;
        p.eliminatedRound = null;
        p.role = p.seat === null ? 'spectator' : p.ready ? 'player' : 'waiting';
      }
      s.round = 0;
      s.ranking = null;
      // First banker: the richest player (the host, who starts with more chips),
      // or a random ready player when the banker rotates.
      const readyIds = seatedPlayers(s).filter((p) => p.role === 'player');
      s.bankerId =
        s.config.bankerSelection === 'richest' ? nextBankerId(s, null)! : readyIds[Math.floor(rng() * readyIds.length)].id;
      log(s, 'log.started', {});
      return { state: startRound(s, now, rng, false) };
    }

    case 'OFFER': {
      if (!isNegotiation(state)) return fail(state, 'err.invalid');
      // Counter-offer during the negotiation.
      if (state.phase === 'RESPONSE' && state.duel?.offer && !state.group) {
        const awaitingId = state.duel.awaiting === 'target' ? state.duel.targetId : state.bankerId;
        if (playerId !== awaitingId) return fail(state, 'err.notYourTurn');
        const s = clone(state);
        const duel = s.duel!;
        const target = getPlayer(s, duel.targetId)!;
        const banker = getPlayer(s, s.bankerId)!;
        duel.cap = duelCap(s, target.id);
        duel.bet = clampAmount(action.amount, { min: Math.min(duel.prevBet, duel.cap), max: duel.cap });
        duel.offers = (duel.offers ?? 1) + 1;
        const me2 = duel.awaiting === 'target' ? target : banker;
        const other = duel.awaiting === 'target' ? banker : target;
        me2.status = 'idle';
        other.status = 'thinking';
        duel.awaiting = duel.awaiting === 'target' ? 'banker' : 'target';
        log(s, 'log.counter', { a: me2.name, n: duel.bet });
        startTimer(s, other.id, now);
        return { state: bump(s) };
      }
      if (state.phase !== 'DAGASH') return fail(state, 'err.phase');
      if (playerId !== openerId(state)) return fail(state, 'err.notYourTurn');
      const range = dagashRange(state);
      if (!range) return fail(state, 'err.noChips');
      const s = clone(state);
      const banker = getPlayer(s, s.bankerId)!;
      const target = currentTarget(s)!;
      const bet = clampAmount(action.amount, range);
      // The other side now accepts the price or counter-offers (no raises in a negotiation).
      const bankerOpens = playerId === s.bankerId;
      s.duel = { targetId: target.id, bet, prevBet: range.min, raises: s.config.maxRaises, awaiting: bankerOpens ? 'target' : 'banker', cap: range.max, offer: true, offers: 1 };
      const answering = bankerOpens ? target : banker;
      (bankerOpens ? banker : target).status = 'idle';
      answering.status = 'thinking';
      log(s, bankerOpens ? 'log.bankerOffer' : 'log.offer', bankerOpens ? { a: banker.name, b: target.name, n: bet } : { a: target.name, n: bet });
      s.phase = 'RESPONSE';
      startTimer(s, answering.id, now);
      return { state: bump(s) };
    }

    case 'DAGASH':
    case 'PASS': {
      // A negotiation cannot be refused: it ends only when one side accepts a price.
      if (state.phase === 'RESPONSE' && state.duel?.offer) return fail(state, 'err.invalid');
      if (isNegotiation(state)) return fail(state, 'err.invalid');
      if (state.phase !== 'DAGASH') return fail(state, 'err.phase');
      if (playerId !== state.bankerId) return fail(state, 'err.notYourTurn');
      if (action.targetId !== state.queue[state.queueIndex]) return fail(state, 'err.invalid');
      const s = clone(state);
      const banker = getPlayer(s, s.bankerId)!;
      const target = currentTarget(s)!;
      banker.status = 'idle';
      if (action.type === 'PASS') {
        doPass(s, target);
        log(s, 'log.pass', { a: banker.name, b: target.name });
        s.queueIndex += 1;
        nextTarget(s, now);
        return { state: bump(s) };
      }
      if (banker.chips <= 0) return fail(state, 'err.noChips');
      const cap = duelCap(s, target.id);
      // The banker names the bet: at least the ante, at most what both can cover.
      const range = dagashRange(s)!;
      const bet = clampAmount(action.amount, range);
      // prevBet = the ante: what the challenged player loses by folding straight away.
      s.duel = { targetId: target.id, bet, prevBet: range.min, raises: 0, awaiting: 'target', cap };
      target.status = 'thinking';
      log(s, 'log.dagash', { a: banker.name, b: target.name, n: bet });
      s.phase = 'RESPONSE';
      startTimer(s, target.id, now);
      return { state: bump(s) };
    }

    case 'DAGASH_ALL': {
      if (state.phase !== 'DAGASH') return fail(state, 'err.phase');
      if (playerId !== state.bankerId) return fail(state, 'err.notYourTurn');
      const range = dagashAllRange(state);
      if (!range) return fail(state, 'err.invalid');
      const s = clone(state);
      const banker = getPlayer(s, s.bankerId)!;
      const bet = clampAmount(action.amount, range);
      const targets = s.queue.slice(s.queueIndex);
      s.group = { bet, targets, index: 0, accepted: [], bankerWonAll: null };
      for (const id of targets) getPlayer(s, id)!.status = 'challenged';
      banker.status = 'idle';
      log(s, 'log.dagashAll', { a: banker.name, n: bet });
      startGroupTurn(s, now);
      return { state: bump(s) };
    }

    case 'ACCEPT':
    case 'RAISE':
    case 'FOLD': {
      if (state.phase !== 'RESPONSE' || !state.duel) return fail(state, 'err.phase');
      const awaitingId = state.duel.awaiting === 'target' ? state.duel.targetId : state.bankerId;
      if (playerId !== awaitingId) return fail(state, 'err.notYourTurn');
      const s = clone(state);
      const duel = s.duel as Duel;
      const target = getPlayer(s, duel.targetId)!;
      const banker = getPlayer(s, s.bankerId)!;

      // "Dagash all": each player only accepts or folds; cards are shown at the end.
      if (s.group) {
        if (action.type === 'RAISE') return fail(state, 'err.cannotRaise');
        if (action.type === 'ACCEPT') {
          s.group.accepted.push(target.id);
          target.status = 'idle';
          log(s, 'log.accept', { a: target.name, n: duel.bet });
        } else {
          settle(s, target, 'fold', -duel.prevBet, duel.bet);
          target.status = 'folded';
          log(s, 'log.fold', { a: target.name, n: duel.prevBet });
        }
        advanceGroup(s, now);
        return { state: bump(s) };
      }

      if (duel.offer && action.type !== 'ACCEPT') return fail(state, 'err.invalid');
      if (action.type === 'ACCEPT') {
        log(s, duel.offer ? (playerId === s.bankerId ? 'log.approveBanker' : 'log.approve') : 'log.accept', { a: me.name, n: duel.bet });
        showdown(s, now);
        return { state: bump(s) };
      }

      if (action.type === 'RAISE') {
        const range = raiseRange(s);
        if (range === null) return fail(state, 'err.cannotRaise');
        const next = clampAmount(action.amount, range);
        duel.prevBet = duel.bet;
        duel.bet = next;
        duel.raises += 1;
        const raiser = duel.awaiting === 'target' ? target : banker;
        const other = duel.awaiting === 'target' ? banker : target;
        raiser.status = 'idle';
        other.status = 'thinking';
        duel.awaiting = duel.awaiting === 'target' ? 'banker' : 'target';
        log(s, next >= duel.cap ? 'log.allIn' : 'log.raise', { a: raiser.name, n: next });
        startTimer(s, other.id, now);
        return { state: bump(s) };
      }

      // FOLD: the folding side pays the bet as it was before the opponent's last raise.
      const cost = foldCost(s);
      if (duel.awaiting === 'target') {
        settle(s, target, 'fold', -cost, duel.bet);
        target.status = 'folded';
        log(s, 'log.fold', { a: target.name, n: cost });
      } else {
        settle(s, target, 'bankerFold', cost, duel.bet);
        target.status = 'won';
        log(s, 'log.fold', { a: banker.name, n: cost });
      }
      banker.status = 'idle';
      s.queueIndex += 1;
      nextTarget(s, now);
      return { state: bump(s) };
    }

    case 'NEXT_ROUND': {
      if (!isHost) return fail(state, 'err.notHost');
      if (state.phase !== 'ROUND_END') return fail(state, 'err.phase');
      return { state: startRound(state, now, rng) };
    }

    case 'END_GAME': {
      if (!isHost) return fail(state, 'err.notHost');
      if (state.phase === 'LOBBY' || state.phase === 'GAME_OVER') return fail(state, 'err.phase');
      const s = clone(state);
      // A round that is still running is cancelled: everybody gets their chips back.
      if (isRoundRunning(s)) {
        for (const p of s.players) {
          if (p.id in s.roundStartChips) p.chips = s.roundStartChips[p.id];
          p.ante = 0;
        }
      }
      log(s, 'log.ended', { a: me.name });
      gameOver(s);
      return { state: bump(s) };
    }

    case 'NEW_GAME': {
      if (!isHost) return fail(state, 'err.notHost');
      if (state.phase !== 'GAME_OVER') return fail(state, 'err.phase');
      const s = clone(state);
      for (const p of s.players) {
        if (p.seat === null) p.seat = freeSeat(s);
        p.chips = startChipsFor(s, p);
        p.ante = 0;
        p.cards = [];
        p.role = p.seat === null ? 'spectator' : 'player';
        p.eliminated = false;
        p.eliminatedRound = null;
        p.inRound = false;
        p.revealed = false;
        p.ready = p.isBot || p.id === s.hostId;
        p.status = p.seat === null ? 'spectator' : 'idle';
      }
      Object.assign(s, {
        phase: 'LOBBY',
        bankerId: null,
        round: 0,
        deck: [],
        queue: [],
        queueIndex: 0,
        duel: null,
        group: null,
        showdown: null,
        deadline: null,
        timerFor: null,
        results: [],
        ranking: null,
      } satisfies Partial<GameState>);
      log(s, 'log.newGame', {});
      return { state: bump(s) };
    }

    default:
      return fail(state, 'err.invalid');
  }
}

/** Allowed new bet for a raise (at least bet x raiseMultiplier, at most all-in), or null. */
function raiseRange(s: GameState): { min: number; max: number } | null {
  const duel = s.duel;
  if (!duel) return null;
  if (duel.raises >= s.config.maxRaises) return null;
  if (duel.bet >= duel.cap) return null;
  return { min: Math.min(duel.bet * s.config.raiseMultiplier, duel.cap), max: duel.cap };
}

/** Allowed bet when the banker dagashes the current target, or null. */
function dagashRange(s: GameState): { min: number; max: number } | null {
  const target = getPlayer(s, s.queue[s.queueIndex]);
  const banker = getPlayer(s, s.bankerId);
  if (!target || !banker || banker.chips <= 0) return null;
  const cap = duelCap(s, target.id);
  return { min: Math.min(target.ante, cap), max: cap };
}

/** Allowed bet for "Dagash all" (only before the first player of the round, with 2+ players). */
function dagashAllRange(s: GameState): { min: number; max: number } | null {
  const banker = getPlayer(s, s.bankerId);
  if (s.phase !== 'DAGASH' || s.queueIndex !== 0 || s.queue.length < 2 || !banker || banker.chips <= 0) return null;
  const antes = s.queue.map((id) => getPlayer(s, id)!.ante);
  return { min: Math.min(...antes, banker.chips), max: banker.chips };
}

/** A requested amount, rounded and kept inside the allowed range (missing = minimum). */
function clampAmount(amount: unknown, range: { min: number; max: number }): number {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return range.min;
  return Math.min(range.max, Math.max(range.min, Math.round(amount)));
}

/** Chips the awaiting side pays if it folds now. */
function foldCost(s: GameState): number {
  const duel = s.duel!;
  // Before any raise prevBet is the ante; after a raise it is the bet before that raise.
  return duel.prevBet;
}

// ---------------------------------------------------------------- time

/**
 * Advance timed phases and apply timeouts. Call it regularly (e.g. every 250 ms).
 * Returns the SAME object when nothing changed.
 */
export function tick(state: GameState, now: number, rng: Rng = cryptoRandom): GameState {
  if (state.deadline === null || now < state.deadline) return state;
  const cfg = state.config;
  switch (state.phase) {
    case 'ANTE': {
      const s = clone(state);
      deal(s, now);
      return bump(s);
    }
    case 'DEAL': {
      const s = clone(state);
      s.queueIndex = 0;
      nextTarget(s, now);
      return bump(s);
    }
    case 'DAGASH': {
      const banker = state.bankerId!;
      const targetId = state.queue[state.queueIndex];
      if (cfg.priceBy !== 'banker') {
        // The opener did not offer a price in time: the minimum price is offered for them.
        const opener = openerId(state)!;
        if (!cfg.useTimer && getPlayer(state, opener)?.connected !== false) return state;
        const withLog = clone(state);
        log(withLog, 'log.timeout', { a: nameOf(state, opener) });
        return applyAction(withLog, opener, { type: 'OFFER' }, now, rng).state;
      }
      // Without a timer only a disconnected banker is auto-played.
      if (!cfg.useTimer && getPlayer(state, banker)?.connected !== false) return state;
      const type = cfg.bankerTimeoutAction === 'dagash' ? 'DAGASH' : 'PASS';
      const withLog = clone(state);
      log(withLog, 'log.timeout', { a: nameOf(state, banker) });
      return applyAction(withLog, banker, { type, targetId }, now, rng).state;
    }
    case 'RESPONSE': {
      const duel = state.duel!;
      const who = duel.awaiting === 'target' ? duel.targetId : state.bankerId!;
      if (!cfg.useTimer && getPlayer(state, who)?.connected !== false) return state;
      const choice = duel.awaiting === 'target' ? cfg.challengedTimeoutAction : cfg.bankerResponseTimeoutAction;
      const withLog = clone(state);
      log(withLog, 'log.timeout', { a: nameOf(state, who) });
      // A negotiation must end with a winner: the silent side accepts the price on the table.
      if (duel.offer && !state.group) return applyAction(withLog, who, { type: 'ACCEPT' }, now, rng).state;
      return applyAction(withLog, who, { type: choice === 'accept' ? 'ACCEPT' : 'FOLD' }, now, rng).state;
    }
    case 'SHOWDOWN': {
      const s = clone(state);
      s.showdown = null;
      s.queueIndex += 1;
      nextTarget(s, now);
      return bump(s);
    }
    case 'ROUND_END':
      return startRound(state, now, rng);
    default:
      return state;
  }
}

// ---------------------------------------------------------------- views

/** Can `viewerId` see the cards of `owner`? */
function canSeeCards(s: GameState, viewerId: string, owner: Player): boolean {
  if (owner.id === viewerId) return true;
  if (s.phase === 'ROUND_END' || s.phase === 'GAME_OVER') return true;
  if (owner.id !== s.bankerId) return owner.revealed;
  // The banker's card: shown only to players whose own duel is finished,
  // and to the current target during the showdown.
  const idx = s.queue.indexOf(viewerId);
  if (idx === -1) return false;
  // After a "Dagash all" showdown everybody in the round sees the banker's card.
  if (s.group && s.group.bankerWonAll !== null) return true;
  return idx < s.queueIndex || (idx === s.queueIndex && s.phase === 'SHOWDOWN');
}

export function allowedActions(s: GameState, viewerId: string): AllowedActions {
  const me = getPlayer(s, viewerId);
  const isHost = viewerId === s.hostId;
  const a: AllowedActions = {
    ready: false,
    start: false,
    editConfig: false,
    kick: [],
    dagash: null,
    dagashRange: null,
    dagashAll: null,
    offer: null,
    pass: null,
    accept: false,
    raise: null,
    fold: false,
    foldCost: 0,
    nextRound: false,
    endGame: false,
    newGame: false,
  };
  if (!me) return a;
  if (s.phase === 'LOBBY') {
    a.ready = me.seat !== null;
    a.editConfig = isHost;
    a.start = isHost && seatedPlayers(s).filter((p) => p.ready).length >= s.config.minPlayers;
  }
  if (isHost) {
    a.kick = s.players
      .filter((p) => p.id !== s.hostId && !(p.inRound && isRoundRunning(s)))
      .map((p) => p.id);
    a.endGame = s.phase !== 'LOBBY' && s.phase !== 'GAME_OVER';
    a.nextRound = s.phase === 'ROUND_END';
    a.newGame = s.phase === 'GAME_OVER';
  }
  if (s.phase === 'DAGASH' && isNegotiation(s)) {
    if (viewerId === openerId(s)) a.offer = dagashRange(s);
    if (viewerId === s.bankerId) a.dagashAll = dagashAllRange(s);
  } else if (s.phase === 'DAGASH' && viewerId === s.bankerId) {
    const target = s.queue[s.queueIndex];
    a.pass = target;
    if (me.chips > 0) {
      a.dagash = target;
      a.dagashRange = dagashRange(s);
      a.dagashAll = dagashAllRange(s);
    }
  }
  if (s.phase === 'RESPONSE' && s.duel) {
    const awaitingId = s.duel.awaiting === 'target' ? s.duel.targetId : s.bankerId;
    if (awaitingId === viewerId && s.duel.offer && !s.group) {
      // Accept the price on the table (cards are shown) or make a counter-offer.
      a.accept = true;
      const cap = duelCap(s, s.duel.targetId);
      a.offer = { min: Math.min(s.duel.prevBet, cap), max: cap };
    } else if (awaitingId === viewerId) {
      a.accept = true;
      a.fold = true;
      a.foldCost = foldCost(s);
      a.raise = raiseRange(s);
    }
  }
  return a;
}

/**
 * The personalised view for one player. Other players' cards are null
 * unless the rules say they are revealed. The deck is never included.
 */
export function getView(s: GameState, viewerId: string, now: number): GameView {
  const players: PublicPlayer[] = s.players.map((p) => {
    const visible = canSeeCards(s, viewerId, p);
    return { ...p, cards: p.cards.map((c) => (visible ? { ...c } : null)) };
  });
  const inDuelPhase = s.phase === 'DAGASH' || s.phase === 'RESPONSE' || s.phase === 'SHOWDOWN';
  return {
    you: viewerId,
    phase: s.phase,
    round: s.round,
    config: { ...s.config },
    hostId: s.hostId,
    bankerId: s.bankerId,
    players,
    currentTargetId: inDuelPhase ? (s.queue[s.queueIndex] ?? null) : null,
    duel: s.duel ? { ...s.duel } : null,
    group: s.group ? structuredClone(s.group) : null,
    showdown: s.showdown ? { ...s.showdown } : null,
    results: s.results.map((r) => ({ ...r })),
    roundStartChips: { ...s.roundStartChips },
    log: s.log.slice(-40),
    ranking: s.ranking ? [...s.ranking] : null,
    // Decision timers are hidden when the game has no timer.
    timer:
      s.deadline !== null && (s.config.useTimer || s.timerFor === null)
        ? { playerId: s.timerFor, remainingMs: Math.max(0, s.deadline - now), totalMs: s.timerTotal }
        : null,
    allowed: allowedActions(s, viewerId),
    rev: s.rev,
  };
}
