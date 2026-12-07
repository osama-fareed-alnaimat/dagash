/**
 * GUEST side. Connects to the host's peer ID, sends actions and receives
 * its personalised view. Reconnects automatically and gives up with
 * "Host left" after HOST_GONE_AFTER_MS of silence.
 */
import Peer, { type DataConnection } from 'peerjs';
import type { GameAction } from '../engine/types';
import { BaseClient, type GameClient } from './client';
import { errorKeyFor } from './host';
import {
  type GuestMessage,
  type HostMessage,
  DISCONNECT_AFTER_MS,
  HOST_GONE_AFTER_MS,
  PEER_OPTIONS,
  iceReady,
  peerIdFor,
  PING_INTERVAL_MS,
  PROTOCOL_VERSION,
  randomId,
} from './protocol';

const TAB_ID_KEY = 'dagash.tabPlayerId';
const ACTIVE_ROOM_KEY = 'dagash.activeRoom';
const roomKey = (code: string) => `dagash.room.${code}`;
/** How long to wait for the first connection before showing an error. */
const FIRST_CONNECT_TIMEOUT_MS = 25_000;

/** Room code this tab was playing in (used to rejoin after a refresh). */
export function activeGuestRoom(): string | null {
  return sessionStorage.getItem(ACTIVE_ROOM_KEY);
}

export class GuestClient extends BaseClient implements GameClient {
  readonly code: string;
  readonly isHost = false;
  readonly isLocal = false;
  playerId: string;

  private readonly name: string;
  /** true when the id came from this tab (refresh) — allowed to take over the seat. */
  private resume: boolean;
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private seq = 0;
  private joined = false;
  private lastHostSeen = 0;
  private destroyed = false;
  private heartbeatTimer: number;
  private reconnectTimer: number | null = null;

  constructor(code: string, name: string) {
    super();
    this.code = code;
    this.name = name;
    // Identity: same tab after refresh → sessionStorage; same browser, new tab → localStorage per room.
    const tabId = sessionStorage.getItem(TAB_ID_KEY);
    const roomId = localStorage.getItem(roomKey(code));
    if (tabId && sessionStorage.getItem(ACTIVE_ROOM_KEY) === code) {
      this.playerId = tabId;
      this.resume = true;
    } else if (roomId) {
      this.playerId = roomId;
      this.resume = false;
    } else {
      this.playerId = randomId();
      this.resume = false;
    }
    this.heartbeatTimer = window.setInterval(() => this.heartbeat(), PING_INTERVAL_MS);
    this.connect();
  }

  // ------------------------------------------------------------ connection

  private connect(): void {
    if (this.destroyed) return;
    void iceReady.then(() => this.connectNow());
  }

  private connectNow(): void {
    if (this.destroyed) return;
    this.update({ status: this.joined ? 'reconnecting' : 'connecting', error: null });
    if (!this.peer || this.peer.destroyed) {
      const peer = new Peer(PEER_OPTIONS);
      this.peer = peer;
      peer.on('open', () => this.openConnection());
      peer.on('disconnected', () => {
        if (!this.destroyed && !peer.destroyed) window.setTimeout(() => !peer.destroyed && peer.reconnect(), 1500);
      });
      peer.on('error', (err) => {
        const type = (err as { type?: string }).type ?? 'unknown';
        if (this.joined) {
          // Already played in this room: keep trying until the host-gone timeout.
          this.scheduleReconnect();
          return;
        }
        this.fail(errorKeyFor(type));
      });
    } else if (this.peer.open) {
      this.openConnection();
    } else if (this.peer.disconnected) {
      this.peer.reconnect();
    }
    if (!this.joined) {
      window.setTimeout(() => {
        if (!this.joined && !this.destroyed && this.snapshot.status === 'connecting') this.fail('err.timeout');
      }, FIRST_CONNECT_TIMEOUT_MS);
    }
  }

  private openConnection(): void {
    if (!this.peer || this.destroyed) return;
    this.conn?.close();
    const conn = this.peer.connect(peerIdFor(this.code), { reliable: true, serialization: 'json' });
    this.conn = conn;
    conn.on('open', () => {
      this.lastHostSeen = Date.now();
      this.send({ v: PROTOCOL_VERSION, t: 'HELLO', playerId: this.playerId, name: this.name, resume: this.resume });
    });
    conn.on('data', (raw) => {
      if (conn !== this.conn) return;
      this.lastHostSeen = Date.now();
      this.onMessage(raw as HostMessage);
    });
    conn.on('close', () => {
      if (conn === this.conn && !this.destroyed) this.scheduleReconnect();
    });
    conn.on('error', () => {
      if (conn === this.conn && !this.destroyed) this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer !== null) return;
    if (this.joined) this.update({ status: 'reconnecting' });
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 2500);
  }

  private fail(errorKey: string): void {
    this.update({ status: 'error', error: errorKey });
    this.conn?.close();
    this.peer?.destroy();
    this.peer = null;
  }

  private send(msg: GuestMessage): void {
    try {
      if (this.conn?.open) this.conn.send(msg);
    } catch {
      /* closed */
    }
  }

  private heartbeat(): void {
    if (this.destroyed) return;
    const now = Date.now();
    this.send({ v: PROTOCOL_VERSION, t: 'PING', ts: now });
    if (!this.joined) return;
    const silence = now - this.lastHostSeen;
    if (silence > HOST_GONE_AFTER_MS) {
      this.update({ status: 'hostLeft' });
      this.shutdown();
    } else if (silence > DISCONNECT_AFTER_MS && this.snapshot.status === 'online') {
      // The host is quiet: drop this connection and try a fresh one.
      this.update({ status: 'reconnecting' });
      this.conn?.close();
      this.scheduleReconnect();
    }
  }

  private onMessage(msg: HostMessage): void {
    if (!msg || typeof msg !== 'object' || msg.v !== PROTOCOL_VERSION) {
      if (msg && typeof msg === 'object' && 'v' in msg) this.fail('err.version');
      return;
    }
    switch (msg.t) {
      case 'JOIN_ACCEPTED':
        this.joined = true;
        this.resume = true;
        sessionStorage.setItem(TAB_ID_KEY, this.playerId);
        sessionStorage.setItem(ACTIVE_ROOM_KEY, this.code);
        localStorage.setItem(roomKey(this.code), this.playerId);
        this.update({ status: 'online', error: null });
        return;
      case 'JOIN_REJECTED':
        if (msg.reason === 'inUse') {
          // That identity is being used in another tab: join as a new player.
          this.playerId = randomId();
          this.resume = false;
          this.send({ v: PROTOCOL_VERSION, t: 'HELLO', playerId: this.playerId, name: this.name, resume: false });
          return;
        }
        this.update({ status: msg.reason === 'kicked' ? 'kicked' : 'rejected', error: `err.${msg.reason}` });
        this.forgetRoom();
        this.shutdown();
        return;
      case 'STATE':
        this.update({ view: msg.view, viewAt: Date.now(), chat: msg.chat, status: 'online' });
        return;
      case 'ERROR':
        this.emitActionError(msg.error);
        return;
      case 'REACTION':
        this.emitReaction(msg.playerId, msg.emoji);
        return;
      case 'PING':
        this.send({ v: PROTOCOL_VERSION, t: 'PONG', ts: msg.ts });
        return;
      case 'PONG':
        return;
      case 'KICKED':
        this.update({ status: 'kicked' });
        this.forgetRoom();
        this.shutdown();
        return;
      case 'HOST_LEFT':
        this.update({ status: 'hostLeft' });
        this.forgetRoom();
        this.shutdown();
        return;
    }
  }

  private forgetRoom(): void {
    localStorage.removeItem(roomKey(this.code));
    sessionStorage.removeItem(ACTIVE_ROOM_KEY);
  }

  private shutdown(): void {
    this.destroyed = true;
    window.clearInterval(this.heartbeatTimer);
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    const peer = this.peer;
    window.setTimeout(() => peer?.destroy(), 300);
  }

  // ------------------------------------------------------------ GameClient API

  sendAction(action: GameAction): void {
    this.seq += 1;
    this.send({ v: PROTOCOL_VERSION, t: 'ACTION', seq: this.seq, action });
  }

  sendChat(text: string): void {
    this.send({ v: PROTOCOL_VERSION, t: 'CHAT', text });
  }

  sendReaction(emoji: string): void {
    this.send({ v: PROTOCOL_VERSION, t: 'REACTION', emoji });
  }

  retry(): void {
    this.destroyed = false;
    this.peer?.destroy();
    this.peer = null;
    window.clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = window.setInterval(() => this.heartbeat(), PING_INTERVAL_MS);
    this.connect();
  }

  /** Leave on purpose: tell the host and forget the room. */
  leave(): void {
    this.send({ v: PROTOCOL_VERSION, t: 'LEAVE' });
    this.forgetRoom();
    this.shutdown();
  }

  /** Close without telling the host (component unmount). */
  destroy(): void {
    this.shutdown();
  }
}
