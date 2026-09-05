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
import { GitAccount } from './git-account.entity';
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
   * Background colour of this person's initials avatar, as a hex string from
   * `AVATAR_COLORS`. There is no UI to change it — it is drawn once at sign-up.
   *
   * Nullable, and deliberately without a column default. A default would make
   * "never assigned" indistinguishable from "assigned that exact colour" —
   * and the obvious default is itself a palette entry — so a database that
   * grew this column through `synchronize` could never be backfilled with
   * varied colours afterwards. Null is the honest "not drawn yet", and the
   * avatar falls back to neutral when it sees one.
   */
  @Column({ type: 'varchar', length: 9, nullable: true })
  avatarColor: string | null;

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

  @OneToMany(() => GitAccount, (account) => account.user)
  gitAccounts: GitAccount[];
}
