import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
} from 'typeorm';
import { Project } from './project.entity';
import { Repository } from './repository.entity';

export type ProjectRepositoryRole = 'single' | 'frontend' | 'backend';

@Entity('project_repositories')
@Unique(['projectId', 'role'])
export class ProjectRepository {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  projectId: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project: Project;

  @Column()
  repositoryId: string;

  @ManyToOne(() => Repository, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'repositoryId' })
  repository: Repository;

  @Column({ type: 'varchar' })
  role: ProjectRepositoryRole;

  @CreateDateColumn()
  createdAt: Date;
}
