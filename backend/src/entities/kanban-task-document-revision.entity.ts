import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
  Unique,
} from 'typeorm';
import { KanbanTaskDocument } from './kanban-task-document.entity';

/**
 * A snapshot of a context document as it stood before it was overwritten.
 *
 * Agents supersede a document by rewriting it whole, so a run that merges badly
 * can silently drop research an earlier run gathered. Every overwrite parks the
 * outgoing text here, in the same transaction that advances the version, which
 * makes that recoverable instead of gone.
 */
@Entity('kanban_task_document_revisions')
@Unique(['documentId', 'version'])
export class KanbanTaskDocumentRevision {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  documentId: string;

  @ManyToOne(() => KanbanTaskDocument, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'documentId' })
  document: KanbanTaskDocument;

  /** The version this snapshot *was* — not the version that replaced it. */
  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'int' })
  byteSize: number;

  @Column({ type: 'varchar', nullable: true })
  authorUserId: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
