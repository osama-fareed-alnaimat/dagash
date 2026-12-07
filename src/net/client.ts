/**
 * Common interface the UI uses to talk to a game, whether this browser is
 * the host, a guest, or a local debug simulation.
 */
import type { GameAction, GameView } from '../engine/types';
import type { ChatMessage } from './protocol';

export type ConnStatus =
  | 'connecting' // opening the connection
  | 'online' // connected and in the room
  | 'reconnecting' // lost the host, trying again
  | 'error' // could not connect (see `error`)
  | 'rejected' // the host refused (see `error`)
  | 'kicked' // removed by the host
  | 'hostLeft'; // the host is gone, game ended

export interface ClientSnapshot {
  status: ConnStatus;
  /** i18n key describing the problem when status is error/rejected. */
  error: string | null;
  view: GameView | null;
  /** Local time (Date.now()) when `view` was received — timers count from here. */
  viewAt: number;
  chat: ChatMessage[];
}

export interface GameClient {
  readonly code: string;
  readonly isHost: boolean;
  /** True for the offline bot simulation. */
  readonly isLocal: boolean;
  getSnapshot(): ClientSnapshot;
  subscribe(listener: () => void): () => void;
  onReaction(listener: (playerId: string, emoji: string) => void): () => void;
  onActionError(listener: (errorKey: string) => void): () => void;
  sendAction(action: GameAction): void;
  sendChat(text: string): void;
  sendReaction(emoji: string): void;
  retry(): void;
  leave(): void;
}

/** Shared listener plumbing for all client implementations. */
export abstract class BaseClient {
  protected snapshot: ClientSnapshot = { status: 'connecting', error: null, view: null, viewAt: 0, chat: [] };
  private listeners = new Set<() => void>();
  private reactionListeners = new Set<(playerId: string, emoji: string) => void>();
  private errorListeners = new Set<(errorKey: string) => void>();

  getSnapshot = (): ClientSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  onReaction(listener: (playerId: string, emoji: string) => void): () => void {
    this.reactionListeners.add(listener);
    return () => this.reactionListeners.delete(listener);
  }

  onActionError(listener: (errorKey: string) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  /** Replace part of the snapshot and notify React. */
  protected update(patch: Partial<ClientSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const l of this.listeners) l();
  }

  protected emitReaction(playerId: string, emoji: string): void {
    for (const l of this.reactionListeners) l(playerId, emoji);
  }

  protected emitActionError(errorKey: string): void {
    for (const l of this.errorListeners) l(errorKey);
  }
}
