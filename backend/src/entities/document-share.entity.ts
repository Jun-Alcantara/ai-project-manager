import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
  Index,
} from 'typeorm';
import { Document } from './document.entity';
import { User } from './user.entity';

export type ShareRole = 'view' | 'edit';

/**
 * A grant of access to one document, from its owner to one project member.
 * `view` and `edit` only — delete is never shareable, so it stays owner-only.
 */
@Entity('document_shares')
@Unique('UQ_document_share', ['documentId', 'userId'])
export class DocumentShare {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  documentId: string;

  @ManyToOne(() => Document, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'documentId' })
  document: Document;

  @Index()
  @Column()
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ type: 'varchar' })
  role: ShareRole;

  @CreateDateColumn()
  createdAt: Date;
}
