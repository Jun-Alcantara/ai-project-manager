import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../../auth/auth.module';
import { KanbanModule } from '../../kanban/kanban.module';
import { ProjectApiToken } from '../../entities/project-api-token.entity';
import { Project } from '../../entities/project.entity';
import { McpService } from './mcp.service';
import { McpController } from './mcp.controller';
import { McpTokenController } from './mcp-token.controller';
import { McpAuthGuard } from './mcp-auth.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectApiToken, Project]),
    AuthModule,
    KanbanModule,
  ],
  controllers: [McpController, McpTokenController],
  providers: [McpService, McpAuthGuard],
  exports: [McpService],
})
export class McpModule {}
