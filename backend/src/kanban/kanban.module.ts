import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Project } from '../entities/project.entity';
import { KanbanBoard } from '../entities/kanban-board.entity';
import { BoardRepository } from '../entities/board-repository.entity';
import { Repository } from '../entities/repository.entity';
import { KanbanColumn } from '../entities/kanban-column.entity';
import { KanbanTask } from '../entities/kanban-task.entity';
import { KanbanTaskComment } from '../entities/kanban-task-comment.entity';
import { KanbanTaskAssignee } from '../entities/kanban-task-assignee.entity';
import { KanbanTag } from '../entities/kanban-tag.entity';
import { KanbanTaskTag } from '../entities/kanban-task-tag.entity';
import { ShortLink } from '../entities/short-link.entity';
import { User } from '../entities/user.entity';
import { ProjectsModule } from '../projects/projects.module';
import { EmbeddingsModule } from '../embeddings/embeddings.module';
import { EventsModule } from '../events/events.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { KanbanController } from './kanban.controller';
import { TaskPreviewController } from './task-preview.controller';
import { ShortLinkController } from './short-link.controller';
import { ShortLinksService } from './short-links.service';
import { KanbanService } from './kanban.service';
import { BoardCloneController } from './board-clone.controller';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Project,
      KanbanBoard,
      // Read through `DataSource.getRepository` rather than injected, so the
      // service's positional constructor (and the specs that call it) stay
      // as they are; registering them here is what loads them under
      // `autoLoadEntities`.
      BoardRepository,
      Repository,
      KanbanColumn,
      KanbanTask,
      KanbanTaskComment,
      KanbanTaskAssignee,
      KanbanTag,
      KanbanTaskTag,
      ShortLink,
      User,
    ]),
    ProjectsModule,
    EmbeddingsModule,
    EventsModule,
    NotificationsModule,
    // Verifies the `?token=` on the board clone SSE stream.
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: '7d' },
      }),
    }),
  ],
  controllers: [
    KanbanController,
    TaskPreviewController,
    ShortLinkController,
    BoardCloneController,
  ],
  providers: [KanbanService, ShortLinksService],
  exports: [KanbanService],
})
export class KanbanModule {}
