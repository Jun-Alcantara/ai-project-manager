import type { NotificationType } from '../entities/notification.entity';
import type {
  CommentWithUser,
  TaskWithSubtaskCount,
} from '../kanban/kanban.service';

/** Everything pushed down a board's stream. Discriminated on `type`. */
export type BoardEvent =
  | { type: 'comment.created'; taskId: string; comment: CommentWithUser }
  | { type: 'comment.updated'; taskId: string; comment: CommentWithUser }
  | { type: 'comment.deleted'; taskId: string; commentId: string }
  /**
   * A task's own fields changed underneath whoever has it open. Raised where a
   * write nobody in the room made lands on the card — resolving an open
   * question rewrites the description, and the reader who pressed the button is
   * not necessarily the only one looking at it.
   *
   * Carries the board's shape of a task, counts and all, rather than the bare
   * one. The card behind the modal is repainted from this too, and a payload
   * without the counts leaves it showing whatever it last loaded — a ticket
   * that gained its open questions in the same write would not say so until
   * the page was reloaded.
   */
  | { type: 'task.updated'; taskId: string; task: TaskWithSubtaskCount }
  /**
   * This card is no longer on this board — transferred away, or deleted.
   *
   * `task.updated` cannot say this: its payload is the board's shape of a card,
   * and a card that has left has nothing on this board to count against, so it
   * would arrive with every count zeroed. A row left behind is worse still —
   * the server looks a task up by `{ id, boardId }`, so every interaction with
   * it would 404.
   *
   * `toBoardId` is where it went, or null when it went nowhere.
   *
   * Note the frontend hand-mirrors this union in the board client rather than
   * importing it; a member added here has to be added there too.
   */
  | { type: 'task.removed'; taskId: string; toBoardId: string | null }
  /**
   * An AI run starting and stopping. Broadcast rather than kept on the client
   * that asked, so a second reader sees "a reply is coming" too, and so the
   * person who asked still sees it after a reload.
   *
   * `rootCommentId` is the thread the answer will land in — an `@ai` reply is
   * always answered inside the conversation that asked, so without it the
   * client can only say "something is running on this card" and has to guess
   * where to say it.
   */
  | { type: 'ai.started'; taskId: string; rootCommentId: string | null }
  | { type: 'ai.finished'; taskId: string; rootCommentId: string | null };

/** A person's own stream: the inbox, and nothing board-specific. */
export type UserEvent = {
  type: 'notification.created';
  notification: NotificationView;
};

export interface NotificationView {
  id: string;
  type: NotificationType;
  projectId: string;
  boardId: string;
  taskId: string;
  commentId: string | null;
  actorName: string;
  taskReference: string | null;
  taskTitle: string;
  excerpt: string;
  readAt: string | null;
  createdAt: string;
}
