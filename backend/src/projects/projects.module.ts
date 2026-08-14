import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Project } from '../entities/project.entity';
import { ProjectRepository } from '../entities/project-repository.entity';
import { ProjectMember } from '../entities/project-member.entity';
import { ProjectInvite } from '../entities/project-invite.entity';
import { Role } from '../entities/role.entity';
import { Repository as RepoEntity } from '../entities/repository.entity';
import { ProjectsService } from './projects.service';
import { ProjectsController } from './projects.controller';
import { MembersService } from './members.service';
import { MembersController } from './members.controller';
import { InvitesController } from './invites.controller';
import { CloneService } from './clone.service';
import { CloneController } from './clone.controller';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { GitHubModule } from '../github/github.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Project,
      ProjectRepository,
      ProjectMember,
      ProjectInvite,
      RepoEntity,
      Role,
    ]),
    AuthModule,
    UsersModule,
    GitHubModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: '7d' },
      }),
    }),
  ],
  controllers: [
    ProjectsController,
    MembersController,
    InvitesController,
    CloneController,
  ],
  providers: [ProjectsService, MembersService, CloneService],
  exports: [ProjectsService, MembersService],
})
export class ProjectsModule {}
