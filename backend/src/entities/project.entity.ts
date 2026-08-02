import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from './user.entity';

@Entity('projects')
export class Project {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column()
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'varchar', nullable: true })
  avatarUrl: string | null;

  @Column({ type: 'varchar', nullable: true })
  repositoryMode: 'single' | 'dual' | null;

  /**
   * Prefix for this project's task references — APRAS for "Academe Portal -
   * RFID Attendance System". Derived from the name the first time a reference
   * is handed out and then frozen: renaming the project must not renumber
   * tickets already quoted in branches, commits and conversations.
   */
  @Column({ type: 'varchar', length: 16, nullable: true })
  taskPrefix: string | null;

  /**
   * Highest reference number handed out so far. Only ever incremented — a
   * deleted task's number stays spent, so a reference always means one task.
   */
  @Column({ type: 'int', default: 0 })
  taskSequence: number;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
