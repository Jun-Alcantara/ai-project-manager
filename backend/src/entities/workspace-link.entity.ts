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
import { Project } from './project.entity';
import { User } from './user.entity';

/**
 * Binds a working directory on a user's machine to a project, server-side.
 *
 * This replaces the `.ai-project-manager.json` file the plugin used to write.
 * Keeping the link here means there is one source of truth (the local file
 * could disagree with the token), it survives reinstalls and new machines, and
 * the web app can show which directories a project is connected to.
 *
 * Several rows may point at the same project: the same repository cloned to a
 * laptop and a server is two workspaces and one project, which is correct.
 * Anything rendering these should group by project rather than treating the
 * extra rows as duplicates.
 */
@Entity('workspace_links')
@Unique('UQ_workspace_link', ['userId', 'workspacePath'])
export class WorkspaceLink {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Index()
  @Column()
  projectId: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project: Project;

  /** Absolute path as the client reported it, minus any trailing separator. */
  @Column()
  workspacePath: string;

  /**
   * Normalised git remote (`github.com/owner/repo`), when the workspace is a
   * repository. A better key than the path for suggesting a project: two
   * checkouts named `api` are ambiguous, their remotes are not.
   */
  @Index()
  @Column({ type: 'varchar', nullable: true })
  gitRemote: string | null;

  /** Hostname of the machine, so the UI can distinguish identical paths. */
  @Column({ type: 'varchar', nullable: true })
  hostLabel: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastSeenAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;
}
