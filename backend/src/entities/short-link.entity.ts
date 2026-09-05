import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { KanbanTask } from './kanban-task.entity';
import { User } from './user.entity';

/**
 * A short code standing in for a task's deep link.
 *
 * Deliberately stores the *task*, not a URL. Two reasons: a stored URL would be
 * a client-supplied redirect target — the open-redirect this design exists to
 * avoid — and a task that moves to another board would leave its old link
 * pointing at the wrong place. The destination is rebuilt from the task's
 * current board every time the code is resolved.
 *
 * One row per task: `taskId` is unique, so re-sharing the same ticket returns
 * the code that already exists rather than minting another. Links never expire.
 */
@Entity('short_links')
export class ShortLink {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** The public half of the link, as it appears in `/s/<code>`. */
  @Index('IDX_short_links_code', { unique: true })
  @Column({ type: 'varchar', length: 16 })
  code: string;

  /**
   * Unique, which is what makes "get or create" a single insert with a
   * conflict rather than a read-then-write race between two people hitting
   * Share at the same moment.
   */
  @Index('IDX_short_links_taskId', { unique: true })
  @Column({ type: 'uuid' })
  taskId: string;

  @ManyToOne(() => KanbanTask, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'taskId' })
  task: KanbanTask;

  /** Who first shared it. Null once that account is deleted — the link lives on. */
  @Column({ type: 'uuid', nullable: true })
  createdByUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'createdByUserId' })
  createdBy: User | null;

  @CreateDateColumn()
  createdAt: Date;
}
