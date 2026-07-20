import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ChatSession } from '../entities/chat-session.entity';
import { ChatMessage } from '../entities/chat-message.entity';
import { Project } from '../entities/project.entity';
import { Agent } from '../entities/agent.entity';
import { ToolCall } from '../entities/tool-call.entity';
import { SlackWorkspace } from '../entities/slack-workspace.entity';
import { AiService } from './ai.service';
import { AgentsService } from './agents/agents.service';
import { FeatureDocumentationService } from './feature-documentation.service';
import { KanbanModule } from '../kanban/kanban.module';
import { ChatController } from './chat.controller';
import { ProjectContextController } from './project-context.controller';
import { ProjectFeaturesController } from './project-features.controller';
import { FeatureDocumentationController } from './feature-documentation.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ChatSession,
      ChatMessage,
      Project,
      Agent,
      ToolCall,
      SlackWorkspace,
    ]),
    AuthModule,
    KanbanModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: '7d' },
      }),
    }),
  ],
  controllers: [
    ChatController,
    ProjectContextController,
    ProjectFeaturesController,
    FeatureDocumentationController,
  ],
  providers: [AiService, AgentsService, FeatureDocumentationService],
  exports: [AiService, AgentsService],
})
export class AiModule {}
