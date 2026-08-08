import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { KanbanTask } from './kanban-task.entity';

export type TaskEmbeddingStatus = 'processing' | 'ready' | 'failed';

/**
 * Whether a ticket has been indexed, and whether what was indexed still matches
 * the ticket. Kept out of `kanban_tasks` so the busiest table in the app is
 * untouched and the whole feature stays droppable.
 *
 * Indexing is deliberately manual — nothing here is written on a task edit. A
 * ticket that changed after indexing goes stale (sourceHash mismatch) rather
 * than being silently re-embedded, so search results never claim to be fresher
 * than they are.
 */
@Entity('task_embedding_states')
export class TaskEmbeddingState {
  @PrimaryColumn({ type: 'uuid' })
  taskId: string;

  @ManyToOne(() => KanbanTask, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'taskId' })
  task: KanbanTask;

  @Index()
  @Column({ type: 'uuid' })
  projectId: string;

  @Column({ type: 'varchar', default: 'processing' })
  status: TaskEmbeddingStatus;

  /**
   * sha256 of the ticket's full text payload at index time. Compared against a
   * hash of the live ticket to decide staleness.
   */
  @Column({ type: 'varchar', length: 64, nullable: true })
  sourceHash: string | null;

  @Column({ type: 'int', default: 0 })
  chunkCount: number;

  @Column({ type: 'varchar', nullable: true })
  model: string | null;

  @Column({ type: 'int', nullable: true })
  dimensions: number | null;

  /** Provider failure text, surfaced back to the button that triggered it. */
  @Column({ type: 'text', nullable: true })
  error: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  embeddedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
