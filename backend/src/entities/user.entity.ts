import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  OneToMany,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { GitHubAccount } from './github-account.entity';
import { Role } from './role.entity';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  email: string;

  @Column()
  firstName: string;

  @Column()
  lastName: string;

  @Column()
  passwordHash: string;

  /**
   * Global role. Nullable so a user can exist before the roles are seeded —
   * RolesService backfills anyone without one to Developer on boot, and a null
   * role is treated as no module access rather than as full access.
   */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  roleId: string | null;

  @ManyToOne(() => Role, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'roleId' })
  role: Role | null;

  @CreateDateColumn()
  createdAt: Date;

  @OneToMany(() => GitHubAccount, (account) => account.user)
  githubAccounts: GitHubAccount[];
}
