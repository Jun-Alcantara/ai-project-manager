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
 * Dual storage, the same deal as a kanban task body:
 * - `content` is lossy markdown — what AI and MCP tools read.
 * - `contentJson` is the BlockNote block tree — the lossless source for the
 *   editor, and the anchor store for future line comments. A line reference is
 *   a BlockNote block id inside `contentJson`; the markdown column is lossy
 *   and must never be used as an anchor.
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

  /** Lossy markdown — what the AI and MCP tools read. */
  @Column({ type: 'text', nullable: true })
  content: string | null;

  /**
   * The BlockNote block document; source of truth for the editor and the
   * anchor store for future line comments (a line = a block id).
   */
  @Column({ type: 'jsonb', nullable: true })
  contentJson: unknown[] | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
