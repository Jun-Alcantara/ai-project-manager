import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Project } from './project.entity';

@Entity('slack_workspaces')
export class SlackWorkspace {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project: Project;

  @Column()
  projectId: string;

  @Column()
  teamId: string;

  @Column()
  teamName: string;

  @Column({ type: 'text' })
  accessTokenEncrypted: string;

  @Column()
  botUserId: string;

  @Column({ type: 'simple-json', default: '[]' })
  scopes: string[];

  @Column({ default: true })
  isActive: boolean;

  @CreateDateColumn()
  createdAt: Date;
}
