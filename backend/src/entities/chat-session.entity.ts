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

  @Column({ type: 'varchar', default: 'web' })
  source: 'web' | 'slack';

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
