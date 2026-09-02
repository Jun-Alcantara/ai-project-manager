import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../../auth/auth.module';
import { KanbanModule } from '../../kanban/kanban.module';
import { EmbeddingsModule } from '../../embeddings/embeddings.module';
import { UploadsModule } from '../../uploads/uploads.module';
import { DocumentsModule } from '../../documents/documents.module';
import { ProjectApiToken } from '../../entities/project-api-token.entity';
import { UserApiToken } from '../../entities/user-api-token.entity';
import { WorkspaceLink } from '../../entities/workspace-link.entity';
import { ProjectMember } from '../../entities/project-member.entity';
import { Project } from '../../entities/project.entity';
import { User } from '../../entities/user.entity';
import { KanbanBoard } from '../../entities/kanban-board.entity';
import { DeviceAuthorization } from '../../entities/device-authorization.entity';
import { McpService } from './mcp.service';
import { McpController } from './mcp.controller';
import { McpAccountController } from './mcp-account.controller';
import { McpTokenController } from './mcp-token.controller';
import { UserTokenController } from './user-token.controller';
import { WorkspaceLinksController } from './workspace-links.controller';
import { DeviceAuthController } from './device-auth.controller';
import { DeviceAuthService } from './device-auth.service';
import { McpAuthGuard } from './mcp-auth.guard';
import { TokenService } from './token.service';
import { WorkspaceLinksService } from './workspace-links.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProjectApiToken,
      UserApiToken,
      WorkspaceLink,
      ProjectMember,
      Project,
      User,
      KanbanBoard,
      DeviceAuthorization,
    ]),
    AuthModule,
    KanbanModule,
    EmbeddingsModule,
    UploadsModule,
    DocumentsModule,
  ],
  controllers: [
    McpController,
    McpAccountController,
    McpTokenController,
    UserTokenController,
    WorkspaceLinksController,
    DeviceAuthController,
  ],
  providers: [
    McpService,
    McpAuthGuard,
    TokenService,
    WorkspaceLinksService,
    DeviceAuthService,
  ],
  exports: [McpService, TokenService, WorkspaceLinksService],
})
export class McpModule {}
