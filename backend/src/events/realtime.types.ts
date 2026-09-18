import type { NotificationType } from '../entities/notification.entity';
import type { CommentWithUser } from '../kanban/kanban.service';

/** Everything pushed down a board's stream. Discriminated on `type`. */
export type BoardEvent =
  | { type: 'comment.created'; taskId: string; comment: CommentWithUser }
  | { type: 'comment.updated'; taskId: string; comment: CommentWithUser }
  | { type: 'comment.deleted'; taskId: string; commentId: string }
  /**
   * An AI run starting and stopping. Broadcast rather than kept on the client
   * that asked, so a second reader sees "a reply is coming" too, and so the
   * person who asked still sees it after a reload.
   */
  | { type: 'ai.started'; taskId: string }
  | { type: 'ai.finished'; taskId: string };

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
