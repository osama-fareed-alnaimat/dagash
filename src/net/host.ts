/**
 * HOST side. This browser owns the real game state, runs the rules engine,
 * validates every incoming action and sends each guest a personalised view.
 *
 * The same class runs the offline debug simulation (network: false) with bots.
 */
import Peer, { type DataConnection } from 'peerjs';
import { botDecision } from '../engine/bots';
import { DEFAULT_CONFIG } from '../engine/config';
import {
  addPlayer,
  applyAction,
  createGame,
  getPlayer,
  getView,
  removePlayer,
  setConnected,
  tick,
} from '../engine/rules';
import type { GameAction, GameConfig, GameState } from '../engine/types';
import { BaseClient, type GameClient } from './client';
import {
  type ChatMessage,
  cleanChat,
  DISCONNECT_AFTER_MS,
  type HostMessage,
  type JoinRejectReason,
  parseGuestMessage,
  PEER_OPTIONS,
  iceReady,
  peerIdFor,
  PING_INTERVAL_MS,
  PROTOCOL_VERSION,
  RateLimiter,
} from './protocol';

const HOST_SAVE_KEY = 'dagash.hostSession';
/** A saved host session older than this is not resumed. */
const RESUME_WINDOW_MS = 15 * 60 * 1000;
const TICK_MS = 250;
const MAX_CHAT = 60;

export interface SavedHostSession {
  code: string;
  hostId: string;
  state: GameState;
  chat: ChatMessage[];
  banned: string[];
  savedAt: number;
}

export function loadHostSession(): SavedHostSession | null {
  try {
    const raw = localStorage.getItem(HOST_SAVE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as SavedHostSession;
    if (!s?.state || Date.now() - s.savedAt > RESUME_WINDOW_MS) return null;
    return s;
  } catch {
    return null;
  }
}

export function clearHostSession(): void {
  localStorage.removeItem(HOST_SAVE_KEY);
}

interface GuestConn {
  conn: DataConnection;
  lastSeen: number;
  lastSeq: number;
  actions: RateLimiter;
  chat: RateLimiter;
  reactions: RateLimiter;
}

export interface HostOptions {
  code: string;
  hostId: string;
  name: string;
  /** false = offline debug simulation. */
  network: boolean;
  config?: GameConfig;
  /** Restore a saved game after a page refresh. */
  restore?: SavedHostSession;
  /** Debug: let a bot play for the host too (watch-only mode). */
  hostIsBot?: boolean;
}

export class HostClient extends BaseClient implements GameClient {
  readonly code: string;
  readonly isHost = true;
  readonly isLocal: boolean;
  readonly playerId: string;

  private state: GameState;
  private chat: ChatMessage[] = [];
  private chatSeq = 0;
  private peer: Peer | null = null;
  private guests = new Map<string, GuestConn>();
  private connOwner = new WeakMap<DataConnection, string>();
  private banned = new Set<string>();
  private timers: number[] = [];
  private botTimer: number | null = null;
  private botFor: string | null = null;
  private destroyed = false;
  private openAttempts = 0;
  private lastSave = 0;
  private readonly network: boolean;
  private readonly hostIsBot: boolean;

  constructor(opts: HostOptions) {
    super();
    this.code = opts.code;
    this.playerId = opts.hostId;
    this.network = opts.network;
    this.isLocal = !opts.network;
    this.hostIsBot = !!opts.hostIsBot;
    if (opts.restore) {
      this.state = opts.restore.state;
      this.chat = opts.restore.chat ?? [];
      this.chatSeq = this.chat.at(-1)?.id ?? 0;
      this.banned = new Set(opts.restore.banned ?? []);
      // Everybody must reconnect after a host refresh.
      for (const p of this.state.players) {
        if (p.id !== this.playerId && !p.isBot) p.connected = false;
      }
    } else {
      this.state = createGame(opts.hostId, opts.name, opts.config ?? DEFAULT_CONFIG);
      if (this.hostIsBot) this.state.players[0].isBot = true;
    }
    this.timers.push(window.setInterval(() => this.onTick(), TICK_MS));
    if (this.network) {
      this.timers.push(window.setInterval(() => this.heartbeat(), PING_INTERVAL_MS));
      this.openPeer();
    } else {
      this.update({ status: 'online' });
    }
    this.publish();
  }

  // ------------------------------------------------------------ bots (debug)

  /** Add a bot player (debug simulation). */
  addBot(name: string): void {
    const id = 'bot' + Math.random().toString(16).slice(2, 10);
    const r = addPlayer(this.state, id, name, true);
    if (!r.error) this.setState(r.state);
  }

  /** Schedule a decision for whichever bot has to act now. */
  private driveBots(): void {
    const s = this.state;
    let actor: string | null = null;
    if (s.phase === 'DAGASH') actor = s.config.priceBy === 'player' ? s.queue[s.queueIndex] : s.bankerId;
    if (s.phase === 'RESPONSE' && s.duel) actor = s.duel.awaiting === 'target' ? s.duel.targetId : s.bankerId;
    const p = getPlayer(s, actor);
    const key = actor ? `${actor}:${s.round}:${s.phase}:${s.queueIndex}:${s.duel?.raises ?? -1}:${s.duel?.offers ?? 0}` : null;
    if (!p || !p.isBot) {
      if (this.botTimer) window.clearTimeout(this.botTimer);
      this.botTimer = null;
      this.botFor = null;
      return;
    }
    if (this.botFor === key) return;
    if (this.botTimer) window.clearTimeout(this.botTimer);
    this.botFor = key;
    const delay = 700 + Math.random() * 1300;
    this.botTimer = window.setTimeout(() => {
      this.botTimer = null;
      const view = getView(this.state, p.id, Date.now());
      const action = botDecision(view);
      if (action) {
        const r = applyAction(this.state, p.id, action, Date.now());
        if (!r.error) this.setState(r.state);
      }
    }, delay);
  }

  // ------------------------------------------------------------ PeerJS

  private openPeer(): void {
    if (this.destroyed) return;
    this.openAttempts += 1;
    this.update({ status: 'connecting', error: null });
    void iceReady.then(() => this.createPeer());
  }

  private createPeer(): void {
    if (this.destroyed) return;
    const peer = new Peer(peerIdFor(this.code), PEER_OPTIONS);
    this.peer = peer;

    peer.on('open', () => {
      this.openAttempts = 0;
      this.update({ status: 'online', error: null });
    });

    peer.on('connection', (conn) => this.acceptConnection(conn));

    peer.on('disconnected', () => {
      // Lost the signalling server (existing games keep working); try to get it back.
      if (!this.destroyed && !peer.destroyed) window.setTimeout(() => !peer.destroyed && peer.reconnect(), 1500);
    });

    peer.on('error', (err) => {
      const type = (err as { type?: string }).type ?? 'unknown';
      // After a page refresh the broker may still hold our old ID for a few seconds.
      if (type === 'unavailable-id' && this.openAttempts < 30) {
        peer.destroy();
        window.setTimeout(() => this.openPeer(), 2000);
        return;
      }
      // Errors about a single guest connection are not fatal for the host.
      if (type === 'peer-unavailable' || type === 'webrtc') return;
      if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
        if (this.snapshot.status === 'online') return; // reconnect handled by 'disconnected'
      }
      this.update({ status: 'error', error: errorKeyFor(type) });
    });
  }

  private acceptConnection(conn: DataConnection): void {
    // Close connections that never say HELLO.
    const helloTimeout = window.setTimeout(() => {
      if (!this.connOwner.has(conn)) conn.close();
    }, 10_000);
    conn.on('data', (raw) => this.onData(conn, raw));
    conn.on('close', () => {
      window.clearTimeout(helloTimeout);
      const id = this.connOwner.get(conn);
      if (!id) return;
      const g = this.guests.get(id);
      if (g && g.conn === conn) {
        this.guests.delete(id);
        this.setState(setConnected(this.state, id, false));
      }
    });
    conn.on('error', () => conn.close());
  }

  private send(conn: DataConnection, msg: HostMessage): void {
    try {
      if (conn.open) conn.send(msg);
    } catch {
      /* connection already gone */
    }
  }

  private reject(conn: DataConnection, reason: JoinRejectReason): void {
    this.send(conn, { v: PROTOCOL_VERSION, t: 'JOIN_REJECTED', reason });
    window.setTimeout(() => conn.close(), 500);
  }

  private onData(conn: DataConnection, raw: unknown): void {
    const msg = parseGuestMessage(raw);
    if (!msg) return; // malformed: ignore
    const now = Date.now();
    if (msg.v !== PROTOCOL_VERSION) return this.reject(conn, 'version');

    if (msg.t === 'HELLO') {
      const id = msg.playerId;
      if (this.banned.has(id)) return this.reject(conn, 'kicked');
      if (id === this.playerId) return this.reject(conn, 'inUse');
      const existing = this.guests.get(id);
      // Same id already connected from another tab? Only the same tab (resume) may take over.
      if (existing && existing.conn !== conn && !msg.resume && now - existing.lastSeen < DISCONNECT_AFTER_MS) {
        return this.reject(conn, 'inUse');
      }
      const r = addPlayer(this.state, id, msg.name);
      if (r.error) return this.reject(conn, r.error);
      if (existing && existing.conn !== conn) existing.conn.close();
      this.connOwner.set(conn, id);
      this.guests.set(id, {
        conn,
        lastSeen: now,
        lastSeq: -1,
        actions: new RateLimiter(8, 4),
        chat: new RateLimiter(4, 0.7),
        reactions: new RateLimiter(5, 1),
      });
      this.send(conn, { v: PROTOCOL_VERSION, t: 'JOIN_ACCEPTED', playerId: id, code: this.code });
      this.setState(setConnected(r.state, id, true), true);
      return;
    }

    // Everything else needs a completed HELLO on this connection.
    const id = this.connOwner.get(conn);
    const g = id ? this.guests.get(id) : undefined;
    if (!id || !g || g.conn !== conn) return;
    g.lastSeen = now;
    if (!getPlayer(this.state, id)?.connected) this.setState(setConnected(this.state, id, true));

    switch (msg.t) {
      case 'PING':
        this.send(conn, { v: PROTOCOL_VERSION, t: 'PONG', ts: msg.ts });
        return;
      case 'PONG':
        return;
      case 'ACTION': {
        if (msg.seq <= g.lastSeq) return; // duplicate
        g.lastSeq = msg.seq;
        if (!g.actions.take()) return;
        const r = applyAction(this.state, id, msg.action, now);
        if (r.error) this.send(conn, { v: PROTOCOL_VERSION, t: 'ERROR', error: r.error });
        else this.setState(r.state);
        return;
      }
      case 'CHAT':
        if (g.chat.take()) this.addChat(id, msg.text);
        return;
      case 'REACTION':
        if (g.reactions.take()) this.broadcastReaction(id, msg.emoji);
        return;
      case 'LEAVE': {
        this.guests.delete(id);
        const s = this.state.phase === 'LOBBY' ? removePlayer(this.state, id) : setConnected(this.state, id, false);
        this.setState(s);
        conn.close();
        return;
      }
    }
  }

  // ------------------------------------------------------------ state

  private setState(next: GameState, forceBroadcast = false): void {
    if (next === this.state && !forceBroadcast) return;
    this.state = next;
    this.save();
    this.publish();
  }

  /** Send every guest their own view and refresh the host's own UI. */
  private publish(): void {
    const now = Date.now();
    const chat = this.chat.slice(-MAX_CHAT);
    for (const [id, g] of this.guests) {
      this.send(g.conn, { v: PROTOCOL_VERSION, t: 'STATE', view: getView(this.state, id, now), chat });
    }
    this.update({ view: getView(this.state, this.playerId, now), viewAt: now, chat });
    this.driveBots();
  }

  private save(): void {
    if (!this.network) return;
    const data: SavedHostSession = {
      code: this.code,
      hostId: this.playerId,
      state: this.state,
      chat: this.chat.slice(-MAX_CHAT),
      banned: [...this.banned],
      savedAt: Date.now(),
    };
    this.lastSave = data.savedAt;
    try {
      localStorage.setItem(HOST_SAVE_KEY, JSON.stringify(data));
    } catch {
      /* storage full or disabled */
    }
  }

  private onTick(): void {
    const next = tick(this.state, Date.now());
    if (next !== this.state) this.setState(next);
    else if (this.network && Date.now() - this.lastSave > 15_000) this.save(); // keep savedAt fresh
  }

  private heartbeat(): void {
    const now = Date.now();
    let s = this.state;
    for (const [id, g] of this.guests) {
      this.send(g.conn, { v: PROTOCOL_VERSION, t: 'PING', ts: now });
      if (now - g.lastSeen > DISCONNECT_AFTER_MS) s = setConnected(s, id, false);
    }
    // Guests without any connection are disconnected too.
    for (const p of s.players) {
      if (p.id !== this.playerId && !p.isBot && p.connected && !this.guests.has(p.id)) s = setConnected(s, p.id, false);
    }
    this.setState(s);
  }

  private addChat(playerId: string, text: string): void {
    const clean = cleanChat(text);
    if (!clean) return;
    const name = getPlayer(this.state, playerId)?.name ?? '?';
    this.chatSeq += 1;
    this.chat.push({ id: this.chatSeq, playerId, name, text: clean, ts: Date.now() });
    if (this.chat.length > MAX_CHAT) this.chat.splice(0, this.chat.length - MAX_CHAT);
    this.save();
    this.publish();
  }

  private broadcastReaction(playerId: string, emoji: string): void {
    for (const g of this.guests.values()) this.send(g.conn, { v: PROTOCOL_VERSION, t: 'REACTION', playerId, emoji });
    this.emitReaction(playerId, emoji);
  }

  // ------------------------------------------------------------ GameClient API (host's own UI)

  sendAction(action: GameAction): void {
    const r = applyAction(this.state, this.playerId, action, Date.now());
    if (r.error) {
      this.emitActionError(r.error);
      return;
    }
    if (action.type === 'KICK') {
      this.banned.add(action.targetId);
      const g = this.guests.get(action.targetId);
      if (g) {
        this.send(g.conn, { v: PROTOCOL_VERSION, t: 'KICKED' });
        this.guests.delete(action.targetId);
        window.setTimeout(() => g.conn.close(), 500);
      }
    }
    this.setState(r.state);
  }

  sendChat(text: string): void {
    this.addChat(this.playerId, text);
  }

  sendReaction(emoji: string): void {
    this.broadcastReaction(this.playerId, emoji);
  }

  retry(): void {
    if (!this.network) return;
    this.peer?.destroy();
    this.openAttempts = 0;
    this.openPeer();
  }

  leave(): void {
    for (const g of this.guests.values()) this.send(g.conn, { v: PROTOCOL_VERSION, t: 'HOST_LEFT' });
    if (this.network) clearHostSession();
    this.destroy();
  }

  /** Stop timers and close the network without telling guests (used on unmount). */
  destroy(): void {
    this.destroyed = true;
    for (const t of this.timers) window.clearInterval(t);
    if (this.botTimer) window.clearTimeout(this.botTimer);
    const peer = this.peer;
    // Give the HOST_LEFT messages a moment to be delivered.
    window.setTimeout(() => peer?.destroy(), 300);
  }
}

/** Map a PeerJS error type to an i18n key. */
export function errorKeyFor(type: string): string {
  switch (type) {
    case 'browser-incompatible':
      return 'err.browser';
    case 'peer-unavailable':
      return 'err.roomNotFound';
    case 'unavailable-id':
      return 'err.idTaken';
    case 'network':
    case 'socket-error':
    case 'socket-closed':
    case 'server-error':
      return 'err.network';
    default:
      return 'err.connect';
  }
}
