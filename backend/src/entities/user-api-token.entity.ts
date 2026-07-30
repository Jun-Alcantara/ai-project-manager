import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from './user.entity';

/**
 * An account-scoped MCP token: it identifies a *user*, not a project.
 *
 * The project-scoped {@link ProjectApiToken} pins a token to one project, which
 * forces the client to know a project UUID before it can do anything, and makes
 * "valid token, wrong project" a routine failure. An account token lets the
 * server answer "which projects does this caller have?" — so the client can
 * offer them by name instead.
 */
@Entity('user_api_tokens')
export class UserApiToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column()
  name: string;

  @Column()
  tokenHash: string;

  /**
   * First 14 characters of the raw token, stored in the clear so a lookup
   * doesn't have to bcrypt-compare against every token in the table.
   */
  @Index()
  @Column()
  tokenPrefix: string;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt: Date | null;

  /** Soft revocation — kept so the UI can show what was revoked and when. */
  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;
}
