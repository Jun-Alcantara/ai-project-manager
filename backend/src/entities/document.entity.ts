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
import { Project } from './project.entity';
import { User } from './user.entity';
import { DocumentFolder } from './document-folder.entity';

/**
 * A Notion-like document. Private by default: only `ownerUserId` can see it
 * until it is shared (directly, or through the folder it sits in).
 *
 * The body lives in `document_blocks`, one row per BlockNote block — the
 * lossless source for the editor, and the anchor store for line comments (a
 * line reference is a block id). `content` is a lossy markdown copy the
 * backend rebuilds from those rows after every write, for the AI and MCP tools
 * to read; it must never be used as an anchor.
 */
@Entity('documents')
export class Document {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  projectId: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project: Project;

  @Column({ type: 'uuid', nullable: true })
  folderId: string | null;

  @ManyToOne(() => DocumentFolder, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'folderId' })
  folder: DocumentFolder | null;

  @Column()
  ownerUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ownerUserId' })
  owner: User;

  @Column()
  title: string;

  /** Lossy markdown, rebuilt from the block rows — what AI and MCP tools read. */
  @Column({ type: 'text', nullable: true })
  content: string | null;

  /**
   * Legacy: the whole BlockNote tree in one column, from before blocks got
   * their own rows. Read once, when a document still at version 0 is split
   * into `document_blocks`, and nulled then. Never written otherwise.
   */
  @Column({ type: 'jsonb', nullable: true })
  contentJson: unknown[] | null;

  /**
   * Bumped by one on every body write. 0 means the body has not been split
   * into block rows yet.
   */
  @Column({ type: 'int', default: 0 })
  version: number;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
