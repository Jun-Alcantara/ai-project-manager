import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Project } from '../entities/project.entity';
import { KanbanBoard } from '../entities/kanban-board.entity';
import { KanbanColumn } from '../entities/kanban-column.entity';
import { KanbanTask } from '../entities/kanban-task.entity';
import { KanbanTaskComment } from '../entities/kanban-task-comment.entity';
import { KanbanTaskAssignee } from '../entities/kanban-task-assignee.entity';
import { User } from '../entities/user.entity';
import { ProjectsModule } from '../projects/projects.module';
import { EmbeddingsModule } from '../embeddings/embeddings.module';
import { EventsModule } from '../events/events.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { KanbanController } from './kanban.controller';
import { TaskPreviewController } from './task-preview.controller';
import { KanbanService } from './kanban.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Project,
      KanbanBoard,
      KanbanColumn,
      KanbanTask,
      KanbanTaskComment,
      KanbanTaskAssignee,
      User,
    ]),
    ProjectsModule,
    EmbeddingsModule,
    EventsModule,
    NotificationsModule,
  ],
  controllers: [KanbanController, TaskPreviewController],
  providers: [KanbanService],
  exports: [KanbanService],
})
export class KanbanModule {}
