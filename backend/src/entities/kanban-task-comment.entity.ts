import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { KanbanTask } from './kanban-task.entity';
import { User } from './user.entity';

/**
 * `error` marks a comment the AI left to explain why it could not answer, so
 * the thread carries the failure instead of a toast that dies on reload.
 *
 * `open_question` is one of the things a drafted spec was unsure about, raised
 * as its own thread so it can be argued in one place and settled there. It is
 * the only kind that can be resolved, and resolving it writes the decision back
 * into the card.
 */
export type KanbanTaskCommentKind = 'message' | 'error' | 'open_question';

@Entity('kanban_task_comments')
export class KanbanTaskComment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // The board counts comments per task on every load.
  @Index('IDX_kanban_task_comments_taskId')
  @Column()
  taskId: string;

  @ManyToOne(() => KanbanTask, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'taskId' })
  task: KanbanTask;

  /**
   * The comment this one answers, or null when it opens a thread.
   *
   * An adjacency list, so the shape is a tree of any depth. Today the service
   * refuses a reply to anything whose `depth` is already 1, which is the whole
   * of the one-level rule — lifting it later needs no migration.
   */
  @Index('IDX_kanban_task_comments_parentCommentId')
  @Column({ type: 'uuid', nullable: true })
  parentCommentId: string | null;

  @ManyToOne(() => KanbanTaskComment, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'parentCommentId' })
  parent: KanbanTaskComment | null;

  /**
   * The comment that opened the thread this one belongs to — itself, for a
   * top-level comment.
   *
   * Denormalized on purpose. `parentCommentId` alone can only be walked one
   * hop at a time, so pulling a deep conversation would cost a query per
   * level; this makes it one indexed read no matter how deep the tree gets.
   */
  @Index('IDX_kanban_task_comments_rootCommentId')
  @Column({ type: 'uuid', nullable: true })
  rootCommentId: string | null;

  /**
   * How far down the tree this sits: 0 opens a thread, 1 answers one. Stored
   * rather than derived so the depth cap is a column read, and so the client
   * can indent without reconstructing the tree first.
   */
  @Column({ type: 'int', default: 0 })
  depth: number;

  @Column({ type: 'varchar', nullable: true })
  userId: string | null;

  @ManyToOne(() => User, {
    onDelete: 'SET NULL',
    nullable: true,
    createForeignKeyConstraints: false,
  })
  @JoinColumn({ name: 'userId' })
  user: User | null;

  /**
   * The name of the MCP token the comment was posted through, when it came from
   * an agent rather than the web app. Denormalized rather than a token FK: the
   * attribution has to survive the token being revoked and deleted.
   */
  @Column({ type: 'varchar', nullable: true })
  agentName: string | null;

  /**
   * The comment body as GitHub-Flavored Markdown. Stays the canonical text:
   * the AI, the MCP tools and the embedding chunker all read this field, and
   * an agent posting over MCP only ever sets this one.
   */
  @Column({ type: 'text' })
  content: string;

  /**
   * The BlockNote block tree behind `content`, when the comment was written in
   * the web composer. Same dual-storage deal as a task's description: the JSON
   * is the lossless one to edit against, the markdown is what everything else
   * reads. Null for agent comments and for anything written before the rich
   * composer existed.
   */
  @Column({ type: 'jsonb', nullable: true })
  contentJson: unknown[] | null;

  /**
   * Whether this comment is an answer or a report that the answer never came.
   * A failed AI run has to leave something behind that survives a reload, and
   * that something must not be mistaken for an answer — not by the reader, not
   * by the embedding chunker, and not by the next run reading the thread.
   */
  @Column({ type: 'varchar', default: 'message' })
  kind: KanbanTaskCommentKind;

  /**
   * When the body was last edited by its author, or null if it never was.
   * Distinct from `updatedAt`, which any write touches.
   */
  @Column({ type: 'timestamp with time zone', nullable: true })
  editedAt: Date | null;

  /**
   * When an `open_question` was settled, or null while it is still open.
   *
   * Only meaningful on that kind. A resolved question keeps its thread — the
   * argument is the record of why the card says what it says — but stops
   * counting as something outstanding.
   */
  @Column({ type: 'timestamp with time zone', nullable: true })
  resolvedAt: Date | null;

  /** Who pressed resolve. Null while open, or if that account is since gone. */
  @Column({ type: 'varchar', nullable: true })
  resolvedByUserId: string | null;

  /**
   * What the AI took the thread to have agreed, written when the question was
   * resolved. Kept beside the comment rather than only folded into the card:
   * the card says what was decided, this says it was decided here, and the two
   * drifting apart is worth being able to see.
   */
  @Column({ type: 'text', nullable: true })
  resolution: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
