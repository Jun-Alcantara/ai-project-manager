import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GitAccount } from '../entities/git-account.entity';
import { Repository as RepoEntity } from '../entities/repository.entity';
import { GitService } from './git.service';
import { GitController } from './git.controller';
import { GitHubProvider } from './providers/github.provider';
import { BitbucketProvider } from './providers/bitbucket.provider';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [TypeOrmModule.forFeature([GitAccount, RepoEntity]), AuthModule],
  controllers: [GitController],
  providers: [GitService, GitHubProvider, BitbucketProvider],
  exports: [GitService],
})
export class GitModule {}
