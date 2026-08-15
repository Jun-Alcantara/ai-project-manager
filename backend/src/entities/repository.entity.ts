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
import { GitAccount } from './git-account.entity';

@Entity('repositories')
@Unique(['gitAccountId', 'providerRepoId'])
export class Repository {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  gitAccountId: string;

  @ManyToOne(() => GitAccount, (account) => account.repositories, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'gitAccountId' })
  gitAccount: GitAccount;

  /** Numeric on GitHub, a UUID on Bitbucket — stored as text either way. */
  @Column()
  providerRepoId: string;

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

  /** Always 0 for Bitbucket, which has no equivalent. */
  @Column({ default: 0 })
  starsCount: number;

  @Column({ nullable: true })
  defaultBranch: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
