import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Unique,
} from 'typeorm';
import { User } from './user.entity';
import { Repository } from './repository.entity';

export type GitProviderKey = 'github' | 'bitbucket';

@Entity('git_accounts')
@Unique(['userId', 'provider', 'providerAccountId'])
export class GitAccount {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  userId: string;

  @ManyToOne(() => User, (user) => user.gitAccounts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ default: 'github' })
  provider: GitProviderKey;

  /**
   * The provider's own account id. GitHub's is numeric and Bitbucket's is a
   * UUID, so it is stored as text and compared as text.
   */
  @Column()
  providerAccountId: string;

  /** Display name, as the provider reports it. */
  @Column()
  username: string;

  /**
   * The login half of the credential, when it differs from the display name.
   * Bitbucket API tokens authenticate as `<atlassian account email>:<token>`,
   * whereas the account shows a Bitbucket nickname. Null for GitHub, where the
   * token alone is the whole credential.
   */
  @Column({ type: 'varchar', nullable: true })
  credentialLogin: string | null;

  @Column({ nullable: true })
  avatarUrl: string;

  @Column({ type: 'text' })
  accessTokenEncrypted: string;

  /**
   * Only set for providers whose access tokens expire (Bitbucket OAuth). The
   * app-password and GitHub flows leave this null.
   */
  @Column({ type: 'text', nullable: true })
  refreshTokenEncrypted: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  tokenExpiresAt: Date | null;

  /** `bearer`, `pat`, or `app_password`. */
  @Column({ nullable: true })
  tokenType: string;

  @Column({ nullable: true })
  scope: string;

  @CreateDateColumn()
  createdAt: Date;

  @OneToMany(() => Repository, (repo) => repo.gitAccount)
  repositories: Repository[];

  repositoryCount?: number;
}
