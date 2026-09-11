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

/**
 * Which half of a ticket a chunk was cut from. Carried on the row rather than
 * inferred, so a search result can say *where* it matched and so comments can
 * be excluded in SQL instead of after the fact.
 */
export type EmbeddingSourceType =
  | 'title'
  | 'description'
  | 'technical_notes'
  | 'acceptance_criteria'
  | 'comment';

/**
 * One embedded passage of one ticket. Tickets are chunked rather than embedded
 * whole so retrieval can hand back the paragraph that actually matched instead
 * of a whole card — the point of the feature is to spend less context, not to
 * rank the same wall of text.
 */
@Entity('task_embedding_chunks')
@Index(['taskId', 'sourceType', 'sourceId', 'chunkIndex'], { unique: true })
export class TaskEmbeddingChunk {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /**
   * Denormalized from the board. The hot query filters by project and orders by
   * vector distance; carrying the project here keeps two joins off that path.
   */
  @Index()
  @Column({ type: 'uuid' })
  projectId: string;

  @Index()
  @Column({ type: 'uuid' })
  taskId: string;

  @ManyToOne(() => KanbanTask, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'taskId' })
  task: KanbanTask;

  /** Denormalized so the optional board filter and the result payload need no join. */
  @Column({ type: 'uuid' })
  boardId: string;

  @Column({ type: 'varchar' })
  sourceType: EmbeddingSourceType;

  /** The comment id when sourceType is 'comment', null for the ticket's own fields. */
  @Column({ type: 'uuid', nullable: true })
  sourceId: string | null;

  /** Ordinal within its source, so a split section can be put back in order. */
  @Column({ type: 'int', default: 0 })
  chunkIndex: number;

  /** Markdown heading the chunk sat under, e.g. "Acceptance Criteria". */
  @Column({ type: 'varchar', nullable: true })
  heading: string | null;

  /**
   * The passage exactly as written. Returned verbatim to the caller — note the
   * text that was *embedded* also carries a ticket-identity prefix, which is
   * deliberately not stored here so results read cleanly.
   */
  @Column({ type: 'text' })
  content: string;

  /** sha256 of the embedded text. Lets an unchanged chunk skip the API on re-embed. */
  @Column({ type: 'varchar', length: 64 })
  contentHash: string;

  /**
   * Dimensions are fixed at 1536 rather than the model's native 3072 because
   * pgvector's HNSW index only covers `vector` up to 2000 dimensions.
   */
  @Column({ type: 'vector', length: 1536 })
  embedding: number[];

  /** Which model produced it, so a mixed-model table is detectable after a swap. */
  @Column({ type: 'varchar' })
  model: string;

  @CreateDateColumn()
  createdAt: Date;
}
