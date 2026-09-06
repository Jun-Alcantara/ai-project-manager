import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Project } from './project.entity';
import { Agent } from './agent.entity';

export type ChatSessionSource = 'web' | 'slack' | 'widget';

/** Sources the chat page's history sidebar lists. */
export const VISIBLE_CHAT_SOURCES: ChatSessionSource[] = ['web', 'slack'];

@Entity('chat_sessions')
export class ChatSession {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  projectId: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project: Project;

  @Column({ type: 'varchar', nullable: true })
  opencodeSessionId: string | null;

  @Column()
  title: string;

  /**
   * Where the conversation came from. 'widget' is the floating chat head: the
   * same agent pipeline, but `getSessions` filters those rows out so they never
   * appear in the chat page's history sidebar. Plain varchar, no DB enum, so
   * new values need no migration.
   */
  @Column({ type: 'varchar', default: 'web' })
  source: ChatSessionSource;

  @Column({ type: 'varchar', nullable: true })
  slackChannelId: string | null;

  @Column({ type: 'varchar', nullable: true })
  slackThreadTs: string | null;

  @Column({ default: false })
  slackSessionEnded: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  slackSessionExpiresAt: Date | null;

  @Column({ type: 'varchar' })
  agentId: string;

  @ManyToOne(() => Agent, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'agentId' })
  agent: Agent;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
