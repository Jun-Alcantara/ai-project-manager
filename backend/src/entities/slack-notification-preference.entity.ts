import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
  Index,
} from 'typeorm';
import { Project } from './project.entity';
import { User } from './user.entity';

/**
 * One person's Slack delivery settings for one project.
 *
 * Deliberately its own table rather than columns on `ProjectMember`. Whether
 * someone can open a project's Slack settings is decided by their global
 * role's module permissions, not by a membership row — so a user can be
 * looking at this page with no `project_members` row to hang a preference on,
 * and creating one to store a toggle would be granting them membership as a
 * side effect.
 *
 * A row exists only once someone has changed something. Absent means defaults:
 * DMs on, delivered to whichever Slack account matches their login email.
 */
@Entity('slack_notification_preferences')
@Unique('UQ_slack_notification_preferences_project_user', [
  'projectId',
  'userId',
])
export class SlackNotificationPreference {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('IDX_slack_notification_preferences_projectId')
  @Column()
  projectId: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project: Project;

  @Index('IDX_slack_notification_preferences_userId')
  @Column()
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column({ default: true })
  dmEnabled: boolean;

  /**
   * The verified Slack account to deliver to. Null means "no manual link" —
   * fall back to matching this user's login email against the workspace.
   *
   * Only ever written after the person proved control of the account by
   * reading a code we DMed to it, so this is not a field a user can point at
   * a colleague.
   */
  @Column({ type: 'varchar', nullable: true })
  slackUserId: string | null;

  /**
   * Which connected workspace `slackUserId` lives in. A project can have more
   * than one workspace connected, and a Slack user id is only meaningful
   * together with the token of the workspace it came from.
   */
  @Column({ type: 'varchar', nullable: true })
  slackWorkspaceId: string | null;

  /** The address that was verified — shown back to the person, not matched on. */
  @Column({ type: 'varchar', nullable: true })
  verifiedEmail: string | null;

  /** Cached at link time so rendering the card costs no Slack API call. */
  @Column({ type: 'varchar', nullable: true })
  slackUserName: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
