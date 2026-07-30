import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Project } from './project.entity';
import { User } from './user.entity';
import type { ProjectMemberRole } from './project-member.entity';

/**
 * A shareable invite link for a project. The token is stored in plaintext on
 * purpose: unlike an API token, the whole point of an invite link is that the
 * owner can copy it again later to re-send it. It only ever grants membership
 * of a single project, and can be revoked or expired at any time.
 */
@Entity('project_invites')
export class ProjectInvite {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  projectId: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project: Project;

  @Index({ unique: true })
  @Column()
  token: string;

  /** Role granted to whoever accepts this invite. */
  @Column({ type: 'varchar', default: 'member' })
  role: ProjectMemberRole;

  /** Optional label so the owner remembers who a link was sent to. */
  @Column({ type: 'varchar', nullable: true })
  note: string | null;

  /** Optional lock — when set, only this email address may accept. */
  @Column({ type: 'varchar', nullable: true })
  email: string | null;

  /** How many times the link may be accepted. null = unlimited. */
  @Column({ type: 'int', nullable: true })
  maxUses: number | null;

  @Column({ type: 'int', default: 0 })
  useCount: number;

  @Column({ type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column()
  createdByUserId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'createdByUserId' })
  createdBy: User;

  @CreateDateColumn()
  createdAt: Date;
}
