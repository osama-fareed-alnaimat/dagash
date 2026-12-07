import { describe, expect, it } from 'vitest';
import { compareCards, compareHands, createDeck, shuffle } from './cards';
import { DEFAULT_CONFIG, sanitizeConfig } from './config';
import {
  addPlayer,
  applyAction,
  createGame,
  getPlayer,
  getView,
  nextBankerId,
  setConnected,
  tick,
} from './rules';
import type { Card, GameAction, GameConfig, GameState } from './types';

// ------------------------------------------------------------------ helpers

const C = (rank: Card['rank'], suit: Card['suit']): Card => ({ rank, suit });

/** Deterministic RNG (mulberry32). */
function seeded(seed = 1): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng0 = () => 0; // always picks the first ready player as banker

/** Simple numbers for most tests: 1000 chips, ante 10, full deck, wins pay 1x, no chip target. */
const CLASSIC: Partial<GameConfig> = {
  cardsPerPlayer: 1,
  startingChips: 1000,
  hostStartingChips: 1000,
  baseBet: 10,
  minRank: 2,
  winMultiplier: 1,
  winTarget: 0,
  bankerSelection: 'rotate',
  targetWinPays: 'bet',
  sweepMultiplier: 1,
  useTimer: true,
  priceBy: 'banker',
};

/** Create a game with n players (ids p0..pn-1), started, and fast-forwarded to the DAGASH phase. */
function setup(n: number, cfg: Partial<GameConfig> = {}): { s: GameState; now: number } {
  let s = createGame('p0', 'P0', { ...DEFAULT_CONFIG, ...CLASSIC, ...cfg });
  for (let i = 1; i < n; i++) s = addPlayer(s, `p${i}`, `P${i}`).state;
  for (let i = 1; i < n; i++) s = act(s, `p${i}`, { type: 'READY', ready: true }, 0);
  s = act(s, 'p0', { type: 'START' }, 0, rng0);
  let now = 0;
  now += 10_000;
  s = tick(s, now); // ANTE -> DEAL
  now += 10_000;
  s = tick(s, now); // DEAL -> DAGASH
  return { s, now };
}

function act(s: GameState, id: string, a: GameAction, now: number, rng = seeded()): GameState {
  const r = applyAction(s, id, a, now, rng);
  if (r.error) throw new Error(`${id} ${a.type}: ${r.error}`);
  return r.state;
}

/** Give fixed cards to players. */
function give(s: GameState, cards: Record<string, Card>): GameState {
  const c = structuredClone(s);
  for (const [id, card] of Object.entries(cards)) getPlayer(c, id)!.cards = [card];
  return c;
}

const chips = (s: GameState, id: string) => getPlayer(s, id)!.chips;

// ------------------------------------------------------------------ cards

describe('cards', () => {
  it('has 52 unique cards and shuffle keeps them', () => {
    const deck = createDeck(2);
    expect(deck).toHaveLength(52);
    const shuffled = shuffle(deck, seeded(42));
    expect(shuffled).toHaveLength(52);
    expect(new Set(shuffled.map((c) => `${c.rank}${c.suit}`)).size).toBe(52);
    expect(shuffled).not.toEqual(deck);
  });

  it('compares by rank A high', () => {
    expect(compareCards(C(14, 'C'), C(13, 'S'), 'suit')).toBe(1);
    expect(compareCards(C(2, 'S'), C(3, 'C'), 'suit')).toBe(-1);
    expect(compareCards(C(10, 'H'), C(11, 'D'), 'push')).toBe(-1);
  });

  it('breaks ties by suit ♠ > ♥ > ♦ > ♣', () => {
    expect(compareCards(C(9, 'S'), C(9, 'H'), 'suit')).toBe(1);
    expect(compareCards(C(9, 'H'), C(9, 'D'), 'suit')).toBe(1);
    expect(compareCards(C(9, 'D'), C(9, 'C'), 'suit')).toBe(1);
    expect(compareCards(C(9, 'C'), C(9, 'S'), 'suit')).toBe(-1);
  });

  it('push rule makes equal ranks a tie', () => {
    expect(compareCards(C(9, 'S'), C(9, 'C'), 'push')).toBe(0);
  });

  it('best card of a hand counts', () => {
    expect(compareHands([C(2, 'S'), C(13, 'C')], [C(12, 'S'), C(11, 'S')], 'suit')).toBe(1);
  });
});

// ------------------------------------------------------------------ config

describe('config', () => {
  it('clamps and ignores invalid values', () => {
    const c = sanitizeConfig(DEFAULT_CONFIG, {
      baseBet: -5,
      cardsPerPlayer: 9,
      tieRule: 'nope',
      hacked: true,
      autoNextRound: 'yes',
    });
    expect(c.baseBet).toBe(1);
    expect(c.cardsPerPlayer).toBe(4);
    expect(c.tieRule).toBe('suit');
    expect(c.autoNextRound).toBe(true);
    expect('hacked' in c).toBe(false);
  });
});

// ------------------------------------------------------------------ lobby

describe('lobby', () => {
  it('rejects the 6th player as full', () => {
    let s = createGame('p0', 'P0');
    for (let i = 1; i < 5; i++) s = addPlayer(s, `p${i}`, `P${i}`).state;
    const r = addPlayer(s, 'p5', 'P5');
    expect(r.error).toBe('full');
  });

  it('needs 2 ready players to start', () => {
    let s = createGame('p0', 'P0');
    s = addPlayer(s, 'p1', 'P1').state;
    expect(applyAction(s, 'p0', { type: 'START' }, 0).error).toBe('err.notEnough');
    s = act(s, 'p1', { type: 'READY', ready: true }, 0);
    expect(applyAction(s, 'p1', { type: 'START' }, 0).error).toBe('err.notHost');
    expect(applyAction(s, 'p0', { type: 'START' }, 0).error).toBeUndefined();
  });

  it('joining mid-game seats the player as waiting, then plays next round', () => {
    let { s, now } = setup(2);
    s = addPlayer(s, 'late', 'Late').state;
    expect(getPlayer(s, 'late')!.role).toBe('waiting');
    expect(getPlayer(s, 'late')!.inRound).toBe(false);
    s = act(s, 'p0', { type: 'PASS', targetId: 'p1' }, now);
    expect(s.phase).toBe('ROUND_END');
    s = act(s, 'p0', { type: 'NEXT_ROUND' }, now);
    expect(getPlayer(s, 'late')!.inRound).toBe(true);
  });

  it('reconnecting keeps seat, cards and chips', () => {
    const { s } = setup(3);
    const before = getPlayer(s, 'p2')!;
    const r = addPlayer(s, 'p2', 'P2');
    expect(r.reconnected).toBe(true);
    const after = getPlayer(r.state, 'p2')!;
    expect(after.seat).toBe(before.seat);
    expect(after.cards).toEqual(before.cards);
    expect(after.chips).toBe(before.chips);
  });
});

// ------------------------------------------------------------------ round

describe('round flow', () => {
  it('collects antes and deals one card each', () => {
    const { s } = setup(3);
    expect(s.phase).toBe('DAGASH');
    expect(s.bankerId).toBe('p0');
    expect(chips(s, 'p1')).toBe(990);
    expect(getPlayer(s, 'p1')!.ante).toBe(10);
    expect(chips(s, 'p0')).toBe(1000);
    for (const p of s.players) expect(p.cards).toHaveLength(1);
    expect(s.queue).toEqual(['p1', 'p2']);
  });

  it('pass returns the ante', () => {
    let { s, now } = setup(3);
    s = act(s, 'p0', { type: 'PASS', targetId: 'p1' }, now);
    expect(chips(s, 'p1')).toBe(1000);
    expect(s.queue[s.queueIndex]).toBe('p2');
  });

  it('accept goes to showdown; higher card wins the bet', () => {
    let { s, now } = setup(2);
    s = give(s, { p0: C(5, 'S'), p1: C(12, 'C') });
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    expect(s.phase).toBe('RESPONSE');
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    expect(s.phase).toBe('SHOWDOWN');
    expect(chips(s, 'p1')).toBe(1010);
    expect(chips(s, 'p0')).toBe(990);
  });

  it('tie with push rule returns the bet', () => {
    let { s, now } = setup(2, { tieRule: 'push' });
    s = give(s, { p0: C(7, 'S'), p1: C(7, 'C') });
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    expect(s.results[0].outcome).toBe('push');
    expect(chips(s, 'p1')).toBe(1000);
    expect(chips(s, 'p0')).toBe(1000);
  });

  it('same rank with suit rule: spade wins', () => {
    let { s, now } = setup(2);
    s = give(s, { p0: C(7, 'C'), p1: C(7, 'S') });
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    expect(s.results[0].outcome).toBe('targetWin');
  });
});

// ------------------------------------------------------------------ raises & folds

describe('raises and folds', () => {
  it('raise doubles the bet and the banker answers', () => {
    let { s, now } = setup(2);
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    s = act(s, 'p1', { type: 'RAISE' }, now);
    expect(s.duel!.bet).toBe(20);
    expect(s.duel!.awaiting).toBe('banker');
    expect(applyAction(s, 'p1', { type: 'ACCEPT' }, now).error).toBe('err.notYourTurn');
  });

  it('allows at most 2 raises per duel', () => {
    let { s, now } = setup(2);
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    s = act(s, 'p1', { type: 'RAISE' }, now); // 20
    s = act(s, 'p0', { type: 'RAISE' }, now); // 40
    expect(s.duel!.bet).toBe(40);
    expect(applyAction(s, 'p1', { type: 'RAISE' }, now).error).toBe('err.cannotRaise');
    expect(getView(s, 'p1', now).allowed.raise).toBeNull();
  });

  it('challenged player folding loses the ante to the banker', () => {
    let { s, now } = setup(2);
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    s = act(s, 'p1', { type: 'FOLD' }, now);
    expect(chips(s, 'p1')).toBe(990);
    expect(chips(s, 'p0')).toBe(1010);
    expect(s.results[0].outcome).toBe('fold');
  });

  it('banker folding after a raise pays the bet before the raise', () => {
    let { s, now } = setup(2);
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    s = act(s, 'p1', { type: 'RAISE' }, now); // 10 -> 20
    s = act(s, 'p0', { type: 'FOLD' }, now);
    expect(chips(s, 'p1')).toBe(1010);
    expect(chips(s, 'p0')).toBe(990);
    expect(s.results[0].outcome).toBe('bankerFold');
  });

  it('target folding after the banker re-raises pays the bet before that raise', () => {
    let { s, now } = setup(2);
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    s = act(s, 'p1', { type: 'RAISE' }, now); // 20
    s = act(s, 'p0', { type: 'RAISE' }, now); // 40
    s = act(s, 'p1', { type: 'FOLD' }, now);
    expect(chips(s, 'p1')).toBe(980);
    expect(chips(s, 'p0')).toBe(1020);
  });
});

// ------------------------------------------------------------------ all-in

describe('all-in cap', () => {
  it('a raise never exceeds what either player owns', () => {
    let { s, now } = setup(2);
    s = structuredClone(s);
    getPlayer(s, 'p1')!.chips = 5; // 5 + ante 10 = 15 total
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    expect(s.duel!.cap).toBe(15);
    s = act(s, 'p1', { type: 'RAISE' }, now);
    expect(s.duel!.bet).toBe(15); // capped, not 20
    expect(applyAction(s, 'p0', { type: 'RAISE' }, now).error).toBe('err.cannotRaise');
    s = give(s, { p0: C(14, 'S'), p1: C(2, 'C') });
    s = act(s, 'p0', { type: 'ACCEPT' }, now);
    expect(chips(s, 'p1')).toBe(0);
    expect(chips(s, 'p0')).toBe(1015);
  });

  it('the ante is capped by the chips a player has', () => {
    let { s, now } = setup(3, { baseBet: 50 });
    s = act(s, 'p0', { type: 'PASS', targetId: 'p1' }, now);
    s = act(s, 'p0', { type: 'PASS', targetId: 'p2' }, now);
    s = structuredClone(s);
    getPlayer(s, 'p0')!.chips = 30; // p0 will pay the ante next round (p1 is banker)
    s = act(s, 'p0', { type: 'NEXT_ROUND' }, now);
    expect(getPlayer(s, 'p0')!.ante).toBe(30);
    expect(getPlayer(s, 'p0')!.chips).toBe(0);
    expect(getPlayer(s, 'p0')!.inRound).toBe(true);
  });

  it('the banker cannot bet more than they own', () => {
    let { s, now } = setup(2);
    s = structuredClone(s);
    getPlayer(s, 'p0')!.chips = 25;
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    s = act(s, 'p1', { type: 'RAISE' }, now);
    expect(s.duel!.bet).toBe(20);
    s = act(s, 'p0', { type: 'RAISE' }, now);
    expect(s.duel!.bet).toBe(25);
  });
});

// ------------------------------------------------------------------ timers

describe('timeouts', () => {
  it('banker timeout = pass; challenged timeout = fold', () => {
    let { s, now } = setup(3);
    now += 21_000;
    s = tick(s, now);
    expect(s.results[0].outcome).toBe('pass');
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p2' }, now);
    now += 21_000;
    s = tick(s, now);
    expect(s.results[1].outcome).toBe('fold');
    expect(s.phase).toBe('ROUND_END');
  });

  it('tick does nothing before the deadline', () => {
    const { s, now } = setup(2);
    expect(tick(s, now + 1000)).toBe(s);
  });
});

// ------------------------------------------------------------------ rotation, elimination, game over

describe('rotation, elimination and game over', () => {
  it('banker rotates clockwise each round', () => {
    let { s, now } = setup(3);
    expect(s.bankerId).toBe('p0');
    s = act(s, 'p0', { type: 'PASS', targetId: 'p1' }, now);
    s = act(s, 'p0', { type: 'PASS', targetId: 'p2' }, now);
    s = act(s, 'p0', { type: 'NEXT_ROUND' }, now);
    expect(s.bankerId).toBe('p1');
    expect(s.queue).toEqual(['p2', 'p0']);
    expect(nextBankerId(s, 'p2')).toBe('p0');
  });

  it('rotation skips eliminated players', () => {
    let { s } = setup(3);
    s = structuredClone(s);
    const p1 = getPlayer(s, 'p1')!;
    p1.chips = 0;
    p1.role = 'spectator';
    p1.eliminated = true;
    expect(nextBankerId(s, 'p0')).toBe('p2');
  });

  it('a player with 0 chips becomes a spectator', () => {
    let { s, now } = setup(3);
    s = structuredClone(s);
    getPlayer(s, 'p2')!.chips = 0; // only the 10 ante left
    s = give(s, { p0: C(14, 'S'), p2: C(2, 'C') });
    s = act(s, 'p0', { type: 'PASS', targetId: 'p1' }, now);
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p2' }, now);
    s = act(s, 'p2', { type: 'ACCEPT' }, now);
    s = tick(s, now + 10_000); // showdown -> round end
    expect(s.phase).toBe('ROUND_END');
    const p2 = getPlayer(s, 'p2')!;
    expect(p2.chips).toBe(0);
    expect(p2.role).toBe('spectator');
    expect(p2.eliminated).toBe(true);
  });

  it('game over when only one player has chips', () => {
    let { s, now } = setup(2);
    s = structuredClone(s);
    getPlayer(s, 'p1')!.chips = 0;
    s = give(s, { p0: C(14, 'S'), p1: C(2, 'C') });
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    s = tick(s, now + 10_000);
    expect(s.phase).toBe('GAME_OVER');
    expect(s.ranking).toEqual(['p0', 'p1']);
  });

  it('host can end the game; a running round is refunded', () => {
    let { s, now } = setup(3);
    s = act(s, 'p0', { type: 'END_GAME' }, now);
    expect(s.phase).toBe('GAME_OVER');
    for (const p of s.players) expect(p.chips).toBe(1000);
    s = act(s, 'p0', { type: 'NEW_GAME' }, now);
    expect(s.phase).toBe('LOBBY');
  });
});

// ------------------------------------------------------------------ hidden information

describe('views hide cards', () => {
  it('a player sees only their own card until the showdown', () => {
    let { s, now } = setup(3);
    const v = getView(s, 'p1', now);
    expect(v.players.find((p) => p.id === 'p1')!.cards[0]).not.toBeNull();
    expect(v.players.find((p) => p.id === 'p0')!.cards[0]).toBeNull();
    expect(v.players.find((p) => p.id === 'p2')!.cards[0]).toBeNull();
    expect('deck' in v).toBe(false);
    // After p1's showdown p1 sees the banker card but p2 still does not.
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1' }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    expect(getView(s, 'p1', now).players.find((p) => p.id === 'p0')!.cards[0]).not.toBeNull();
    expect(getView(s, 'p2', now).players.find((p) => p.id === 'p0')!.cards[0]).toBeNull();
    expect(getView(s, 'p2', now).players.find((p) => p.id === 'p1')!.cards[0]).not.toBeNull();
  });

  it('rejects actions from the wrong player or phase', () => {
    const { s, now } = setup(3);
    expect(applyAction(s, 'p1', { type: 'DAGASH', targetId: 'p2' }, now).error).toBe('err.notYourTurn');
    expect(applyAction(s, 'p0', { type: 'DAGASH', targetId: 'p2' }, now).error).toBe('err.invalid');
    expect(applyAction(s, 'p1', { type: 'ACCEPT' }, now).error).toBe('err.phase');
    expect(applyAction(s, 'ghost', { type: 'FOLD' }, now).error).toBe('err.notInRoom');
  });
});

// ------------------------------------------------------------------ default ruleset (10–A, chosen bets, x2 wins, 1,000,000 target)

describe('default ruleset', () => {
  it('uses a 20-card deck from 10 to A; players start with 10,000 and the host with 15,000', () => {
    const deck = createDeck(DEFAULT_CONFIG.minRank);
    expect(deck).toHaveLength(20);
    expect(deck.every((c) => c.rank >= 10)).toBe(true);
    const s = setupDefault(5).s;
    expect(s.deck).toHaveLength(0); // 5 players x 4 cards = the whole 20-card deck
    for (const p of s.players) expect(p.cards).toHaveLength(4);
    expect(chips(s, 'p0')).toBe(15_000);
    expect(chips(s, 'p1')).toBe(9_900); // 10,000 minus the ante
    expect(s.bankerId).toBe('p0'); // the richest player is the banker
  });

  it('the banker chooses the dagash amount, kept between the ante and the cap', () => {
    let { s, now } = setupDefault(2);
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 2500 }, now);
    expect(s.duel!.bet).toBe(2500);
    ({ s, now } = setupDefault(2));
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 1 }, now);
    expect(s.duel!.bet).toBe(100); // never below the ante
    ({ s, now } = setupDefault(2));
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 999_999 }, now);
    expect(s.duel!.bet).toBe(10_000); // all-in cap
  });

  it('a raise is at least double and can be any amount up to all-in', () => {
    let { s, now } = setupDefault(2);
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 500 }, now);
    expect(getView(s, 'p1', now).allowed.raise).toEqual({ min: 1000, max: 10_000 });
    s = act(s, 'p1', { type: 'RAISE', amount: 700 }, now);
    expect(s.duel!.bet).toBe(1000);
    s = act(s, 'p0', { type: 'RAISE', amount: 4321 }, now);
    expect(s.duel!.bet).toBe(4321);
  });

  it('folding straight after a big dagash only loses the ante', () => {
    let { s, now } = setupDefault(2);
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 5000 }, now);
    s = act(s, 'p1', { type: 'FOLD' }, now);
    expect(chips(s, 'p1')).toBe(9_900);
    expect(chips(s, 'p0')).toBe(15_100);
  });

  it('a normal duel pays only the agreed price (no x2)', () => {
    let { s, now } = setupDefault(2);
    s = give(s, { p0: C(10, 'C'), p1: C(14, 'S') });
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 1000 }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    expect(chips(s, 'p1')).toBe(11_000);
    expect(chips(s, 'p0')).toBe(14_000);
  });

  it('winMultiplier can still make normal wins pay more', () => {
    let { s, now } = setupDefault(2, { winMultiplier: 2 });
    s = give(s, { p0: C(10, 'C'), p1: C(14, 'S') });
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 1000 }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    expect(chips(s, 'p1')).toBe(12_000);
    expect(chips(s, 'p0')).toBe(14_000);
  });

  it('the banker winning a normal duel gets the price once', () => {
    let { s, now } = setupDefault(2);
    s = give(s, { p0: C(14, 'S'), p1: C(10, 'C') });
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 1000 }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    expect(chips(s, 'p1')).toBe(9_000);
    expect(chips(s, 'p0')).toBe(16_000);
  });

  it('reaching the chip target ends the game at the end of the round', () => {
    let { s, now } = setupDefault(3, { winTarget: 18_000 });
    s = give(s, { p0: C(10, 'C'), p1: C(14, 'S'), p2: C(11, 'H') });
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 9000 }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now); // p1: 10000 + 9000 = 19000
    s = tick(s, now + 10_000); // next target
    expect(s.phase).toBe('DAGASH');
    s = act(s, 'p0', { type: 'PASS', targetId: 'p2' }, now + 10_000);
    expect(s.phase).toBe('GAME_OVER');
    expect(s.ranking![0]).toBe('p1');
  });
});

/** Like setup() but with the real default rules (banker names the price unless cfg says otherwise). */
function setupDefault(n: number, cfg: Partial<GameConfig> = {}): { s: GameState; now: number } {
  return setup(n, { ...DEFAULT_CONFIG, priceBy: 'banker', ...cfg });
}

// ------------------------------------------------------------------ banker = richest, "Dagash all"

describe('banker and Dagash all', () => {
  it('the richest player becomes the banker for the next round', () => {
    let { s, now } = setupDefault(3);
    s = give(s, { p0: C(10, 'C'), p1: C(14, 'S'), p2: C(11, 'H') });
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 6000 }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now); // p1: 16,000, banker: 9,000
    s = tick(s, now + 10_000);
    s = act(s, 'p0', { type: 'PASS', targetId: 'p2' }, now + 10_000);
    expect(s.phase).toBe('ROUND_END');
    s = act(s, 'p0', { type: 'NEXT_ROUND' }, now + 10_000);
    expect(s.bankerId).toBe('p1');
  });

  it('Dagash all: everybody accepts and the banker beats all → banker chips x2', () => {
    let { s, now } = setupDefault(3);
    s = give(s, { p0: C(14, 'S'), p1: C(10, 'C'), p2: C(11, 'H') });
    expect(getView(s, 'p0', now).allowed.dagashAll).toEqual({ min: 100, max: 15_000 });
    s = act(s, 'p0', { type: 'DAGASH_ALL', amount: 1000 }, now);
    expect(s.duel!.targetId).toBe('p1');
    expect(getView(s, 'p1', now).allowed.raise).toBeNull(); // only accept or fold
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    expect(s.duel!.targetId).toBe('p2');
    s = act(s, 'p2', { type: 'ACCEPT' }, now);
    expect(s.phase).toBe('SHOWDOWN');
    expect(s.group!.bankerWonAll).toBe(true);
    // 15,000 + 2 x 1,000 (bets won) = 17,000, then x2
    expect(chips(s, 'p0')).toBe(34_000);
    expect(chips(s, 'p1')).toBe(9_000);
    expect(chips(s, 'p2')).toBe(9_000);
    s = tick(s, now + 20_000);
    expect(s.phase).toBe('ROUND_END');
  });

  it('Dagash all: if someone folds there is no x2 bonus', () => {
    let { s, now } = setupDefault(3);
    s = give(s, { p0: C(14, 'S'), p1: C(10, 'C'), p2: C(11, 'H') });
    s = act(s, 'p0', { type: 'DAGASH_ALL', amount: 1000 }, now);
    s = act(s, 'p1', { type: 'FOLD' }, now); // loses only the ante
    s = act(s, 'p2', { type: 'ACCEPT' }, now);
    expect(s.group!.bankerWonAll).toBe(false);
    expect(chips(s, 'p1')).toBe(9_900);
    expect(chips(s, 'p0')).toBe(15_000 + 100 + 1_000);
  });

  it('Dagash all: a player who beats the banker doubles their chips', () => {
    let { s, now } = setupDefault(3);
    s = give(s, { p0: C(12, 'S'), p1: C(14, 'C'), p2: C(11, 'H') });
    s = act(s, 'p0', { type: 'DAGASH_ALL', amount: 1000 }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    s = act(s, 'p2', { type: 'ACCEPT' }, now);
    expect(chips(s, 'p1')).toBe(20_000);
    expect(chips(s, 'p2')).toBe(9_000);
    expect(chips(s, 'p0')).toBe(15_000 - 1_000 + 1_000);
    // Everybody sees the banker's card after the group showdown.
    expect(getView(s, 'p2', now).players.find((p) => p.id === 'p0')!.cards[0]).not.toBeNull();
  });

  it('Dagash all is only offered at the start of the round', () => {
    let { s, now } = setupDefault(3);
    s = act(s, 'p0', { type: 'PASS', targetId: 'p1' }, now);
    expect(getView(s, 'p0', now).allowed.dagashAll).toBeNull();
    expect(applyAction(s, 'p0', { type: 'DAGASH_ALL', amount: 500 }, now).error).toBe('err.invalid');
  });
});

// ------------------------------------------------------------------ no timer (default)

describe('no decision timer', () => {
  it('connected players can take as long as they like', () => {
    let { s, now } = setupDefault(3);
    expect(s.phase).toBe('DAGASH');
    const later = tick(s, now + 10 * 60_000);
    expect(later).toBe(s);
    expect(getView(s, 'p0', now).timer).toBeNull();
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 500 }, now);
    expect(tick(s, now + 10 * 60_000)).toBe(s);
  });

  it('a disconnected player is still auto-played so the game does not freeze', () => {
    let { s, now } = setupDefault(3);
    s = act(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 500 }, now);
    s = setConnected(s, 'p1', false);
    s = tick(s, now + 21_000);
    expect(s.results[0].outcome).toBe('fold');
  });
});

// ------------------------------------------------------------------ the player offers a price, the banker approves (default)

describe('player offers a price to the banker', () => {
  const offerRules = { priceBy: 'player' as const };

  it('the player whose turn it is names the price; the banker cannot dagash one player', () => {
    const { s, now } = setupDefault(3, offerRules);
    expect(s.phase).toBe('DAGASH');
    expect(getView(s, 'p1', now).allowed.offer).toEqual({ min: 100, max: 10_000 });
    expect(getView(s, 'p2', now).allowed.offer).toBeNull();
    expect(getView(s, 'p0', now).allowed.dagash).toBeNull();
    expect(getView(s, 'p0', now).allowed.dagashAll).not.toBeNull(); // Dagash all is still possible
    expect(applyAction(s, 'p0', { type: 'DAGASH', targetId: 'p1', amount: 500 }, now).error).toBe('err.invalid');
    expect(applyAction(s, 'p2', { type: 'OFFER', amount: 500 }, now).error).toBe('err.notYourTurn');
  });

  it('banker approves → cards are shown at the offered price', () => {
    let { s, now } = setupDefault(2, offerRules);
    s = give(s, { p0: C(14, 'S'), p1: C(10, 'C') });
    s = act(s, 'p1', { type: 'OFFER', amount: 3000 }, now);
    expect(s.phase).toBe('RESPONSE');
    const a = getView(s, 'p0', now).allowed;
    expect(a.accept).toBe(true);
    expect(a.offer).toEqual({ min: 100, max: 10_000 }); // counter-offer possible
    expect(a.pass).toBeNull(); // no refusing
    expect(a.raise).toBeNull();
    expect(a.fold).toBe(false);
    s = act(s, 'p0', { type: 'ACCEPT' }, now);
    expect(s.phase).toBe('SHOWDOWN');
    expect(chips(s, 'p1')).toBe(7_000);
    expect(chips(s, 'p0')).toBe(15_000 + 3_000);
  });

  it('banker and player counter-offer until one accepts; refusing is not possible', () => {
    let { s, now } = setupDefault(3, offerRules);
    s = give(s, { p0: C(10, 'C'), p1: C(14, 'S'), p2: C(11, 'H') });
    s = act(s, 'p1', { type: 'OFFER', amount: 3000 }, now);
    expect(applyAction(s, 'p0', { type: 'PASS', targetId: 'p1' }, now).error).toBe('err.invalid');
    s = act(s, 'p0', { type: 'OFFER', amount: 500 }, now); // banker counters
    expect(s.duel!.bet).toBe(500);
    expect(s.duel!.awaiting).toBe('target');
    expect(getView(s, 'p1', now).allowed.offer).not.toBeNull();
    s = act(s, 'p1', { type: 'OFFER', amount: 1500 }, now); // player counters back
    expect(s.duel!.awaiting).toBe('banker');
    s = act(s, 'p0', { type: 'ACCEPT' }, now); // banker: Dagash at 1,500
    expect(s.phase).toBe('SHOWDOWN');
    expect(chips(s, 'p1')).toBe(11_500); // only the agreed price, no x2
    expect(chips(s, 'p0')).toBe(15_000 - 1_500);
  });

  it('the player can approve the banker\u2019s counter-offer', () => {
    let { s, now } = setupDefault(2, offerRules);
    s = give(s, { p0: C(14, 'S'), p1: C(10, 'C') });
    s = act(s, 'p1', { type: 'OFFER', amount: 100 }, now);
    s = act(s, 'p0', { type: 'OFFER', amount: 2000 }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    expect(s.phase).toBe('SHOWDOWN');
    expect(chips(s, 'p1')).toBe(8_000);
  });

  it('the offer is kept between the ante and what both can cover', () => {
    let { s, now } = setupDefault(2, offerRules);
    s = act(s, 'p1', { type: 'OFFER', amount: 5 }, now);
    expect(s.duel!.bet).toBe(100);
    ({ s, now } = setupDefault(2, offerRules));
    s = act(s, 'p1', { type: 'OFFER', amount: 1e9 }, now);
    expect(s.duel!.bet).toBe(10_000);
  });

  it('a disconnected player offers the minimum, and a silent side accepts, so the duel still ends', () => {
    let { s, now } = setupDefault(3, { ...offerRules, useTimer: false });
    s = setConnected(s, 'p1', false);
    s = tick(s, now + 21_000);
    expect(s.duel!.bet).toBe(100);
    expect(s.duel!.awaiting).toBe('banker');
    s = act(s, 'p0', { type: 'OFFER', amount: 900 }, now + 21_000);
    s = tick(s, now + 50_000); // p1 still disconnected → accepts 900
    expect(s.phase).toBe('SHOWDOWN');
  });
});

// ------------------------------------------------------------------ the banker offers a price to each player (default)

describe('banker offers a price to each player', () => {
  it('the banker opens; the player accepts or counter-offers until one side accepts', () => {
    let { s, now } = setupDefault(3, { priceBy: 'bankerOffer' });
    s = give(s, { p0: C(14, 'S'), p1: C(10, 'C'), p2: C(11, 'H') });
    expect(getView(s, 'p0', now).allowed.offer).toEqual({ min: 100, max: 10_000 });
    expect(getView(s, 'p0', now).allowed.dagashAll).not.toBeNull();
    expect(getView(s, 'p1', now).allowed.offer).toBeNull();
    expect(applyAction(s, 'p1', { type: 'OFFER', amount: 500 }, now).error).toBe('err.notYourTurn');
    s = act(s, 'p0', { type: 'OFFER', amount: 2000 }, now);
    expect(s.duel!.awaiting).toBe('target');
    s = act(s, 'p1', { type: 'OFFER', amount: 800 }, now); // player counters
    expect(s.duel!.awaiting).toBe('banker');
    s = act(s, 'p0', { type: 'ACCEPT' }, now); // banker: Dagash at 800
    expect(s.phase).toBe('SHOWDOWN');
    expect(chips(s, 'p1')).toBe(9_200);
    expect(chips(s, 'p0')).toBe(15_800);
  });

  it('is the default rule', () => {
    expect(DEFAULT_CONFIG.priceBy).toBe('bankerOffer');
  });
});

// ------------------------------------------------------------------ banker buys and beats everybody one by one

describe('banker beats every player of the round', () => {
  it('one-by-one: the banker deals with everyone and wins all → remaining chips x2', () => {
    let { s, now } = setupDefault(3, { priceBy: 'bankerOffer' });
    s = give(s, { p0: C(14, 'S'), p1: C(10, 'C'), p2: C(11, 'H') });
    s = act(s, 'p0', { type: 'OFFER', amount: 1000 }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    s = tick(s, now + 10_000);
    s = act(s, 'p0', { type: 'OFFER', amount: 2000 }, now + 10_000);
    s = act(s, 'p2', { type: 'ACCEPT' }, now + 10_000);
    s = tick(s, now + 20_000);
    expect(s.phase).toBe('ROUND_END');
    // 15,000 + 1,000 + 2,000 = 18,000, then x2
    expect(chips(s, 'p0')).toBe(36_000);
  });

  it('no bonus if even one player beats the banker', () => {
    let { s, now } = setupDefault(3, { priceBy: 'bankerOffer' });
    s = give(s, { p0: C(13, 'S'), p1: C(10, 'C'), p2: C(14, 'H') });
    s = act(s, 'p0', { type: 'OFFER', amount: 1000 }, now);
    s = act(s, 'p1', { type: 'ACCEPT' }, now);
    s = tick(s, now + 10_000);
    s = act(s, 'p0', { type: 'OFFER', amount: 2000 }, now + 10_000);
    s = act(s, 'p2', { type: 'ACCEPT' }, now + 10_000);
    s = tick(s, now + 20_000);
    expect(chips(s, 'p0')).toBe(15_000 + 1_000 - 2_000);
  });
});
