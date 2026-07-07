import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
} from 'typeorm';
import { GitHubAccount } from './github-account.entity';

@Entity('repositories')
@Unique(['githubAccountId', 'githubRepoId'])
export class Repository {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  githubAccountId: string;

  @ManyToOne(() => GitHubAccount, (account) => account.repositories, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'githubAccountId' })
  githubAccount: GitHubAccount;

  @Column()
  githubRepoId: number;

  @Column()
  name: string;

  @Column()
  fullName: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ default: false })
  private: boolean;

  @Column()
  htmlUrl: string;

  @Column({ nullable: true })
  cloneUrl: string;

  @Column({ nullable: true })
  language: string;

  @Column({ default: 0 })
  starsCount: number;

  @Column({ nullable: true })
  defaultBranch: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
