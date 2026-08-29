import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Project } from '../entities/project.entity';
import { KanbanBoard } from '../entities/kanban-board.entity';
import { KanbanColumn } from '../entities/kanban-column.entity';
import { KanbanTask } from '../entities/kanban-task.entity';
import { KanbanEpic } from '../entities/kanban-epic.entity';
import { KanbanTaskComment } from '../entities/kanban-task-comment.entity';
import { User } from '../entities/user.entity';
import { ProjectsModule } from '../projects/projects.module';
import { EmbeddingsModule } from '../embeddings/embeddings.module';
import { EventsModule } from '../events/events.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { KanbanController } from './kanban.controller';
import { KanbanService } from './kanban.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Project,
      KanbanBoard,
      KanbanColumn,
      KanbanTask,
      KanbanEpic,
      KanbanTaskComment,
      User,
    ]),
    ProjectsModule,
    EmbeddingsModule,
    EventsModule,
    NotificationsModule,
  ],
  controllers: [KanbanController],
  providers: [KanbanService],
  exports: [KanbanService],
})
export class KanbanModule {}
