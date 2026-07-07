import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Project } from '../entities/project.entity';
import { ProjectRepository } from '../entities/project-repository.entity';
import { Repository as RepoEntity } from '../entities/repository.entity';
import { ProjectsService } from './projects.service';
import { ProjectsController } from './projects.controller';
import { CloneService } from './clone.service';
import { CloneController } from './clone.controller';
import { AuthModule } from '../auth/auth.module';
import { GitHubModule } from '../github/github.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Project, ProjectRepository, RepoEntity]),
    AuthModule,
    GitHubModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: '7d' },
      }),
    }),
  ],
  controllers: [ProjectsController, CloneController],
  providers: [ProjectsService, CloneService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
