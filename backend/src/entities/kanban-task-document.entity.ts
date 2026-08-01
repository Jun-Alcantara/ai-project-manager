import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Unique,
} from 'typeorm';
import { KanbanTask } from './kanban-task.entity';
import { KanbanTaskComment } from './kanban-task-comment.entity';
import { User } from './user.entity';

/**
 * A markdown dossier an agent leaves on a task — the research that is too
 * technical for the stakeholder-facing ticket body. It is not a real file: the
 * content lives here, so it is access-controlled with the project rather than
 * world-readable like the blobs under `/uploads/`.
 *
 * The task owns it; `commentId` only says which comment shows the chip, so
 * deleting a comment cannot destroy the research. Keyed by (taskId, slug) so
 * re-running a command refreshes the document instead of piling up duplicates.
 */
@Entity('kanban_task_documents')
@Unique(['taskId', 'slug'])
export class KanbanTaskDocument {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  taskId: string;

  @ManyToOne(() => KanbanTask, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'taskId' })
  task: KanbanTask;

  /**
   * The comment that announced this document. Cleared rather than cascaded so
   * tidying up a comment never takes the document with it — the task modal
   * surfaces documents with no comment under "Unlinked context".
   */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  commentId: string | null;

  @ManyToOne(() => KanbanTaskComment, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'commentId' })
  comment: KanbanTaskComment | null;

  /** Stable upsert key within a task, e.g. `implementation-context`. */
  @Column({ type: 'varchar', length: 64 })
  slug: string;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'text' })
  content: string;

  /** Kept so listings can show a size without ever selecting `content`. */
  @Column({ type: 'int' })
  byteSize: number;

  /** Bumped on every supersede; the previous text lands in the revisions table. */
  @Column({ type: 'int', default: 1 })
  version: number;

  /** Null means the in-app AI agent wrote it, matching KanbanTaskComment. */
  @Column({ type: 'varchar', nullable: true })
  authorUserId: string | null;

  @ManyToOne(() => User, {
    onDelete: 'SET NULL',
    nullable: true,
    createForeignKeyConstraints: false,
  })
  @JoinColumn({ name: 'authorUserId' })
  author: User | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
