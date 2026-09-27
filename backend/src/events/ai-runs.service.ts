import { Injectable } from '@nestjs/common';

/**
 * Which tasks have an AI reply in flight.
 *
 * Lives here rather than inside the AI service so the kanban side can read it
 * without depending on the AI module — `getTask` needs it to tell a reader who
 * just opened the card that an answer is already on its way.
 *
 * In-memory, like the stream it feeds: a restart loses the flag, which shows
 * up as a spinner that stops rather than an answer that goes missing. The
 * reply itself is saved to the database either way.
 */
@Injectable()
export class AiRunsService {
  /**
   * Task id → the thread the answer is bound for. A map rather than a set
   * because a reader who opens the card mid-run needs to know *where* the
   * answer is coming, not just that it is: an `@ai` asked inside a
   * conversation is answered inside it, and the spinner belongs there.
   */
  private readonly running = new Map<string, string | null>();

  /** Returns false if a run is already in flight for this task. */
  start(taskId: string, rootCommentId: string | null = null): boolean {
    if (this.running.has(taskId)) return false;
    this.running.set(taskId, rootCommentId);
    return true;
  }

  finish(taskId: string): void {
    this.running.delete(taskId);
  }

  isRunning(taskId: string): boolean {
    return this.running.has(taskId);
  }

  /** The thread a run is answering into, or null when nothing is running. */
  runningThread(taskId: string): string | null {
    return this.running.get(taskId) ?? null;
  }
}
