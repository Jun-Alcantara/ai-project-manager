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
import { BoardCloneService } from './board-clone.service';
import { BoardWorkspaces } from './board-workspaces';
import { WorkspaceSweeper } from './workspace-sweeper';
import { BoardWorkspaceResolver } from './board-workspace-resolver';
import { KanbanBoard } from '../entities/kanban-board.entity';
import { BoardRepository } from '../entities/board-repository.entity';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { GitModule } from '../git/git.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Project,
      ProjectRepository,
      ProjectMember,
      ProjectInvite,
      RepoEntity,
      Role,
      KanbanBoard,
      BoardRepository,
    ]),
    AuthModule,
    UsersModule,
    GitModule,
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
  providers: [
    ProjectsService,
    MembersService,
    CloneService,
    WorkspaceSweeper,
    BoardCloneService,
    { provide: BoardWorkspaces, useExisting: BoardCloneService },
    BoardWorkspaceResolver,
  ],
  // BoardCloneService lives here, not in KanbanModule, so ProjectsService can
  // use it on project delete without KanbanModule ⇄ ProjectsModule imports.
  exports: [
    ProjectsService,
    MembersService,
    BoardCloneService,
    BoardWorkspaces,
    BoardWorkspaceResolver,
  ],
})
export class ProjectsModule {}
