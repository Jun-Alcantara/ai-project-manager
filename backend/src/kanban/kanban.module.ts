import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Project } from '../entities/project.entity';
import { KanbanBoard } from '../entities/kanban-board.entity';
import { KanbanColumn } from '../entities/kanban-column.entity';
import { KanbanTask } from '../entities/kanban-task.entity';
import { KanbanTaskComment } from '../entities/kanban-task-comment.entity';
import { KanbanTaskDocument } from '../entities/kanban-task-document.entity';
import { KanbanTaskDocumentRevision } from '../entities/kanban-task-document-revision.entity';
import { User } from '../entities/user.entity';
import { ProjectsModule } from '../projects/projects.module';
import { KanbanController } from './kanban.controller';
import { KanbanService } from './kanban.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Project,
      KanbanBoard,
      KanbanColumn,
      KanbanTask,
      KanbanTaskComment,
      KanbanTaskDocument,
      KanbanTaskDocumentRevision,
      User,
    ]),
    ProjectsModule,
  ],
  controllers: [KanbanController],
  providers: [KanbanService],
  exports: [KanbanService],
})
export class KanbanModule {}
