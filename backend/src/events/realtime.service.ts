import { Injectable, Logger } from '@nestjs/common';
import type { BoardEvent, UserEvent } from './realtime.types';

type Listener<T> = (event: T) => void;

/**
 * The app's only push channel. Subscribers are SSE responses held open by
 * `RealtimeController`; publishers are the kanban and AI services.
 *
 * In-process on purpose. The backend runs as a single Render instance, so a
 * plain in-memory fan-out is the whole of it — no broker, no extra dependency.
 * The cost is that this stops working the moment a second instance exists: two
 * readers on different instances would each only see their own writes. If the
 * service is ever scaled out, this class is the one thing that has to move to
 * Redis pub/sub, and nothing above it has to change.
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);

  private readonly boardListeners = new Map<
    string,
    Set<Listener<BoardEvent>>
  >();
  private readonly userListeners = new Map<string, Set<Listener<UserEvent>>>();

  subscribeToBoard(
    boardId: string,
    listener: Listener<BoardEvent>,
  ): () => void {
    return this.add(this.boardListeners, boardId, listener);
  }

  subscribeToUser(userId: string, listener: Listener<UserEvent>): () => void {
    return this.add(this.userListeners, userId, listener);
  }

  publishToBoard(boardId: string, event: BoardEvent): void {
    this.emit(this.boardListeners, boardId, event);
  }

  publishToUser(userId: string, event: UserEvent): void {
    this.emit(this.userListeners, userId, event);
  }

  private add<T>(
    registry: Map<string, Set<Listener<T>>>,
    key: string,
    listener: Listener<T>,
  ): () => void {
    let listeners = registry.get(key);
    if (!listeners) {
      listeners = new Set();
      registry.set(key, listeners);
    }
    listeners.add(listener);

    return () => {
      const current = registry.get(key);
      if (!current) return;
      current.delete(listener);
      // Drop the bucket with its last listener, or a long-lived process
      // accumulates an empty Set per board anyone ever opened.
      if (current.size === 0) registry.delete(key);
    };
  }

  private emit<T>(
    registry: Map<string, Set<Listener<T>>>,
    key: string,
    event: T,
  ): void {
    const listeners = registry.get(key);
    if (!listeners) return;
    // Copied before iterating: a listener that unsubscribes itself mid-emit
    // would otherwise mutate the Set being walked.
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch (err) {
        // One dead SSE response must not stop the others being told.
        this.logger.warn(
          `Realtime listener for ${key} threw: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }
}
