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
  private readonly running = new Set<string>();

  /** Returns false if a run is already in flight for this task. */
  start(taskId: string): boolean {
    if (this.running.has(taskId)) return false;
    this.running.add(taskId);
    return true;
  }

  finish(taskId: string): void {
    this.running.delete(taskId);
  }

  isRunning(taskId: string): boolean {
    return this.running.has(taskId);
  }
}
