import {
  Entity,
  PrimaryColumn,
  Column,
  UpdateDateColumn,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Document } from './document.entity';

/**
 * One BlockNote block of a document — a paragraph, a heading, a list item, an
 * image. The document body is the tree these rows make: `parentId` names the
 * block this one is nested under (null at the top level) and `position` orders
 * it among its siblings.
 *
 * `id` is BlockNote's own block id, stable for the block's whole life, which
 * is what makes a row addressable by a partial edit and a line comment alike.
 * It is only unique within a document, hence the composite key.
 *
 * `children` is deliberately not stored: it is the other rows pointing here.
 */
@Entity('document_blocks')
@Index('IDX_document_blocks_siblings', ['documentId', 'parentId', 'position'])
export class DocumentBlock {
  @PrimaryColumn('uuid')
  documentId: string;

  @ManyToOne(() => Document, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'documentId' })
  document: Document;

  @PrimaryColumn()
  id: string;

  @Column({ type: 'varchar', nullable: true })
  parentId: string | null;

  /**
   * Sibling order. A float so a block can be slotted between two others by
   * taking the midpoint, without renumbering everything after it.
   */
  @Column({ type: 'double precision' })
  position: number;

  @Column()
  type: string;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  props: Record<string, unknown>;

  /**
   * Inline content (an array) or table content (an object); null for blocks
   * that hold none, such as an image or a divider.
   */
  @Column({ type: 'jsonb', nullable: true })
  content: unknown;

  /**
   * The document version that last changed this block. A partial save names
   * the version it started from, and a mismatch means someone else changed
   * the block in between.
   */
  @Column({ type: 'int' })
  version: number;

  @UpdateDateColumn()
  updatedAt: Date;
}
