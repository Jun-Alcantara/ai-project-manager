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
import { KanbanTaskComment } from '../entities/kanban-task-comment.entity';
import { AiService } from './ai.service';
import { AgentsService } from './agents/agents.service';
import { FeatureDocumentationService } from './feature-documentation.service';
import { KanbanModule } from '../kanban/kanban.module';
import { ChatController } from './chat.controller';
import { ProjectContextController } from './project-context.controller';
import { ProjectFeaturesController } from './project-features.controller';
import { FeatureDocumentationController } from './feature-documentation.controller';
import { TaskCommentAiService } from './task-comment-ai.service';
import { TaskCommentAiController } from './task-comment-ai.controller';
import { GitModule } from '../git/git.module';
import { EventsModule } from '../events/events.module';
import { DocumentsModule } from '../documents/documents.module';
import { PageContextService } from './page-context.service';
import { TaskDraftService } from './task-draft.service';
import { TaskDraftController } from './task-draft.controller';
import { OpenQuestionService } from './open-question.service';
import { ProjectsModule } from '../projects/projects.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ChatSession,
      ChatMessage,
      Project,
      Agent,
      ToolCall,
      SlackWorkspace,
      KanbanTaskComment,
    ]),
    AuthModule,
    KanbanModule,
    // BoardWorkspaceResolver (which folder an AI run reads) and the
    // BoardWorkspaces change feed that clears cached chat agents.
    ProjectsModule,
    DocumentsModule,
    GitModule,
    EventsModule,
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
    TaskCommentAiController,
    TaskDraftController,
  ],
  providers: [
    AiService,
    AgentsService,
    FeatureDocumentationService,
    TaskCommentAiService,
    PageContextService,
    TaskDraftService,
    OpenQuestionService,
  ],
  exports: [AiService, AgentsService],
})
export class AiModule {}
