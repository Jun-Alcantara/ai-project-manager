import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Document } from './document.entity';

export type BlockRevisionKind = 'created' | 'edited' | 'moved' | 'deleted';

/**
 * One block's state as of one document version — the history behind
 * `document_blocks`. Only changed blocks get a revision, so a save that edits
 * one line of a long document adds one row here.
 *
 * The state of the whole document at version V is, for each block, its
 * revision with the highest `version` <= V: that one says whether the block
 * exists (`deleted` means gone) and where it sits. Its type, props and content
 * come from the highest such revision with `hasContent` — a `moved` revision
 * records only the new place, so it does not copy the block's content again.
 *
 * Saves by the same person to the same block in quick succession are merged
 * into one revision (its `version` and `updatedAt` move forward), so history
 * holds one entry per editing session rather than one per autosave.
 */
@Entity('document_block_revisions')
@Index('IDX_block_revisions_block', ['documentId', 'blockId', 'version'])
@Index('IDX_block_revisions_version', ['documentId', 'version'])
export class DocumentBlockRevision {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  documentId: string;

  @ManyToOne(() => Document, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'documentId' })
  document: Document;

  @Column()
  blockId: string;

  /** The document version this state belongs to. */
  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'varchar' })
  kind: BlockRevisionKind;

  /** Placement; null on a `deleted` revision. */
  @Column({ type: 'varchar', nullable: true })
  parentId: string | null;

  @Column({ type: 'double precision', nullable: true })
  position: number | null;

  /**
   * True when type/props/content below hold the block's full state. False for
   * `moved` (content unchanged, look further back) and `deleted`.
   */
  @Column({ type: 'boolean' })
  hasContent: boolean;

  @Column({ type: 'varchar', nullable: true })
  type: string | null;

  @Column({ type: 'jsonb', nullable: true })
  props: Record<string, unknown> | null;

  @Column({ type: 'jsonb', nullable: true })
  content: unknown;

  /** Who made the change; null for the baseline taken when a legacy body was split. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  /** When this editing session started. */
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** The last save merged into this revision. */
  @Column({ type: 'timestamptz' })
  updatedAt: Date;
}
