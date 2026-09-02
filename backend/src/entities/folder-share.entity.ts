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
import { DocumentFolder } from './document-folder.entity';
import { User } from './user.entity';
import type { ShareRole } from './document-share.entity';

/**
 * A grant of access to a folder from its owner to one project member. Sharing
 * a folder grants the same role to every document inside it.
 */
@Entity('folder_shares')
@Unique('UQ_folder_share', ['folderId', 'userId'])
export class FolderShare {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  folderId: string;

  @ManyToOne(() => DocumentFolder, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'folderId' })
  folder: DocumentFolder;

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
