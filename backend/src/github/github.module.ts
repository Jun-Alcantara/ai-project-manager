import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GitHubAccount } from '../entities/github-account.entity';
import { Repository as RepoEntity } from '../entities/repository.entity';
import { GitHubService } from './github.service';
import { GitHubController } from './github.controller';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [TypeOrmModule.forFeature([GitHubAccount, RepoEntity]), AuthModule],
  controllers: [GitHubController],
  providers: [GitHubService],
  exports: [GitHubService],
})
export class GitHubModule {}
