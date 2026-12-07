/**
 * Network message protocol between host and guests.
 * Every message carries `v` (protocol version) and `t` (type).
 */
import type { GameAction, GameView } from '../engine/types';

export const PROTOCOL_VERSION = 1;

/** PeerJS IDs are "dagash-" + room code. */
export const PEER_PREFIX = 'dagash-';
/** Unambiguous characters (no 0/O, 1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

export const PING_INTERVAL_MS = 3000;
export const DISCONNECT_AFTER_MS = 10_000;
export const HOST_GONE_AFTER_MS = 60_000;
export const MAX_CHAT_LENGTH = 200;

/**
 * ICE servers. STUN finds a direct route between devices; TURN relays the traffic when a direct
 * route is impossible (mobile data, strict routers). Without a working TURN server, players on
 * different networks often cannot connect at all.
 *
 * TURN is set at build time (see .env.example):
 *   VITE_TURN_API_URL      – a URL returning a JSON array of ICE servers (e.g. Metered's credentials API)
 *   VITE_TURN_URLS         – comma-separated turn: URLs, with VITE_TURN_USERNAME / VITE_TURN_CREDENTIAL
 */
const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

export const PEER_OPTIONS = {
  debug: 1,
  config: { iceServers: ICE_SERVERS },
};

const env = import.meta.env as Record<string, string | undefined>;

async function loadIceServers(): Promise<void> {
  const urls = env.VITE_TURN_URLS?.split(',').map((u) => u.trim()).filter(Boolean);
  if (urls?.length) {
    ICE_SERVERS.push({ urls, username: env.VITE_TURN_USERNAME, credential: env.VITE_TURN_CREDENTIAL });
  }
  const api = env.VITE_TURN_API_URL;
  if (api) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch(api, { signal: ctrl.signal });
      clearTimeout(timer);
      const list = (await res.json()) as RTCIceServer[];
      if (Array.isArray(list)) ICE_SERVERS.push(...list.filter((x) => x && x.urls));
    } catch {
      // No relay this time: direct connections still work on most networks.
    }
  }
}

/** Resolves once the TURN servers are known. Create Peers only after this. */
export const iceReady: Promise<void> = typeof window === 'undefined' ? Promise.resolve() : loadIceServers();

/** True when a relay server is configured (used for a better error hint). */
export const hasTurn = (): boolean => ICE_SERVERS.some((s) => [s.urls].flat().some((u) => String(u).startsWith('turn')));

export function makeRoomCode(): string {
  const buf = new Uint32Array(CODE_LENGTH);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join('');
}

export function normalizeRoomCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/^.*#/, '')
    .replace(PEER_PREFIX.toUpperCase(), '')
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, CODE_LENGTH);
}

export function isValidRoomCode(code: string): boolean {
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c));
}

export function peerIdFor(code: string): string {
  return PEER_PREFIX + code;
}

export function randomId(): string {
  const buf = new Uint8Array(12);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface ChatMessage {
  id: number;
  playerId: string;
  name: string;
  text: string;
  ts: number;
}

export type JoinRejectReason = 'full' | 'kicked' | 'version' | 'inUse';

/** Messages a guest sends to the host. */
export type GuestMessage =
  | { v: number; t: 'HELLO'; playerId: string; name: string; resume: boolean }
  | { v: number; t: 'ACTION'; seq: number; action: GameAction }
  | { v: number; t: 'CHAT'; text: string }
  | { v: number; t: 'REACTION'; emoji: string }
  | { v: number; t: 'PING'; ts: number }
  | { v: number; t: 'PONG'; ts: number }
  | { v: number; t: 'LEAVE' };

/** Messages the host sends to a guest. */
export type HostMessage =
  | { v: number; t: 'JOIN_ACCEPTED'; playerId: string; code: string }
  | { v: number; t: 'JOIN_REJECTED'; reason: JoinRejectReason }
  | { v: number; t: 'STATE'; view: GameView; chat: ChatMessage[] }
  | { v: number; t: 'ERROR'; error: string }
  | { v: number; t: 'REACTION'; playerId: string; emoji: string }
  | { v: number; t: 'PING'; ts: number }
  | { v: number; t: 'PONG'; ts: number }
  | { v: number; t: 'KICKED' }
  | { v: number; t: 'HOST_LEFT' };

/** Quick reactions allowed in the game. */
export const REACTIONS = ['👍', '😂', '😮', '😡', '🔥', '👏', '🤝', '😭'];

const ACTION_TYPES = new Set([
  'READY',
  'START',
  'SET_CONFIG',
  'KICK',
  'DAGASH',
  'DAGASH_ALL',
  'OFFER',
  'PASS',
  'ACCEPT',
  'RAISE',
  'FOLD',
  'NEXT_ROUND',
  'END_GAME',
  'NEW_GAME',
]);

/**
 * Validate the SHAPE of an untrusted message from a guest.
 * (Game legality is checked afterwards by the rules engine.)
 */
export function parseGuestMessage(raw: unknown): GuestMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.t !== 'string' || typeof m.v !== 'number') return null;
  switch (m.t) {
    case 'HELLO':
      if (typeof m.playerId !== 'string' || !/^[a-f0-9]{8,64}$/.test(m.playerId)) return null;
      if (typeof m.name !== 'string') return null;
      return { v: m.v, t: 'HELLO', playerId: m.playerId, name: m.name.slice(0, 40), resume: m.resume === true };
    case 'ACTION': {
      const a = m.action as Record<string, unknown> | undefined;
      if (typeof m.seq !== 'number' || !a || typeof a !== 'object' || !ACTION_TYPES.has(a.type as string)) return null;
      if ('targetId' in a && typeof a.targetId !== 'string') return null;
      return { v: m.v, t: 'ACTION', seq: m.seq, action: a as unknown as GameAction };
    }
    case 'CHAT':
      if (typeof m.text !== 'string') return null;
      return { v: m.v, t: 'CHAT', text: m.text };
    case 'REACTION':
      if (typeof m.emoji !== 'string' || !REACTIONS.includes(m.emoji)) return null;
      return { v: m.v, t: 'REACTION', emoji: m.emoji };
    case 'PING':
    case 'PONG':
      return { v: m.v, t: m.t, ts: typeof m.ts === 'number' ? m.ts : 0 };
    case 'LEAVE':
      return { v: m.v, t: 'LEAVE' };
    default:
      return null;
  }
}

export function cleanChat(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_CHAT_LENGTH);
}

/** Simple token bucket: allows `capacity` events, refilled at `perSecond`. */
export class RateLimiter {
  private tokens: number;
  private last = Date.now();
  constructor(
    private capacity: number,
    private perSecond: number,
  ) {
    this.tokens = capacity;
  }
  take(): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((now - this.last) / 1000) * this.perSecond);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
