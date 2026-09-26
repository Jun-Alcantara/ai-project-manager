import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from './user.entity';
import { Project } from './project.entity';

/**
 * What a notice is about. Named rather than implied because the column stores
 * the bare string and every reader — the bell's headline, the desktop
 * notification's title — switches on it.
 *
 * The column is a plain `character varying` with no constraint, so a new kind
 * costs no migration. What it does cost is a headline in `notification-bell.tsx`
 * and a Slack text in `SlackNotifierService`; a kind that reaches the inbox
 * without either reads as a blank row.
 */
export type NotificationType =
  'comment_mention' | 'comment_reply' | 'task_assigned' | 'task_status_changed';

/**
 * One entry in a person's in-app inbox. Deliberately denormalized: the notice
 * has to keep reading correctly after the comment it points at is deleted or
 * the task is renamed, and the sidebar must not fan out into four joins to
 * render a list.
 */
@Entity('notifications')
// Named to match the migration exactly. Development creates these through
// synchronize and production through the migration; if the two disagreed on a
// name, a database would end up carrying both copies of the same index.
@Index('IDX_notifications_user_created', ['userId', 'createdAt'])
@Index('IDX_notifications_commentId', ['commentId'])
export class Notification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('IDX_notifications_userId')
  @Column()
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'varchar' })
  type: NotificationType;

  @Column()
  projectId: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project: Project;

  /** Everything the inbox needs to build a one-click link to the card. */
  @Column({ type: 'varchar' })
  boardId: string;

  @Column({ type: 'varchar' })
  taskId: string;

  /**
   * Null once the comment is deleted — the notice outlives what it points at —
   * and null from the start for the kinds that are not about a comment at all.
   */
  @Column({ type: 'varchar', nullable: true })
  commentId: string | null;

  /** Who did it, resolved at write time so a removed member still reads right. */
  @Column({ type: 'varchar' })
  actorName: string;

  @Column({ type: 'varchar', nullable: true })
  taskReference: string | null;

  @Column({ type: 'varchar' })
  taskTitle: string;

  /**
   * A short plain-text detail line, so the sidebar shows the gist without a
   * fetch. What it holds depends on `type`: the comment's lead-in for
   * `comment_mention`, the card's column (and due date, if it has one) for
   * `task_assigned`, and `From → To` for `task_status_changed`.
   */
  @Column({ type: 'text' })
  excerpt: string;

  @Index('IDX_notifications_readAt')
  @Column({ type: 'timestamp with time zone', nullable: true })
  readAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;
}
