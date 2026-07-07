import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
} from 'typeorm';
import { User } from './user.entity';
import { Repository } from './repository.entity';

@Entity('github_accounts')
export class GitHubAccount {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  userId: string;

  @ManyToOne(() => User, (user) => user.githubAccounts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column()
  githubUserId: number;

  @Column()
  username: string;

  @Column({ nullable: true })
  avatarUrl: string;

  @Column({ type: 'text' })
  accessTokenEncrypted: string;

  @Column({ nullable: true })
  tokenType: string;

  @Column({ nullable: true })
  scope: string;

  @CreateDateColumn()
  createdAt: Date;

  @OneToMany(() => Repository, (repo) => repo.githubAccount)
  repositories: Repository[];

  repositoryCount?: number;
}
