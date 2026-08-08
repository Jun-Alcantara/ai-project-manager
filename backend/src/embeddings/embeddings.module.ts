import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  KanbanBoard,
  KanbanTask,
  KanbanTaskComment,
  TaskEmbeddingChunk,
  TaskEmbeddingState,
} from '../entities';
import { ProjectsModule } from '../projects/projects.module';
import { EmbeddingProvider } from './embedding.provider';
import { TaskEmbeddingService } from './task-embedding.service';

/**
 * Depends on repositories and ProjectsService only — never on KanbanService —
 * so KanbanModule and McpModule can both import it without a cycle.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      KanbanTask,
      KanbanTaskComment,
      KanbanBoard,
      TaskEmbeddingChunk,
      TaskEmbeddingState,
    ]),
    ProjectsModule,
  ],
  providers: [EmbeddingProvider, TaskEmbeddingService],
  exports: [TaskEmbeddingService],
})
export class EmbeddingsModule {}
