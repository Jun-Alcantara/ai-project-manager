import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  KanbanBoard,
  KanbanTask,
  KanbanTaskComment,
  TaskEmbeddingChunk,
  TaskEmbeddingState,
} from '../entities';
import { ProjectsService } from '../projects/projects.service';
import {
  ChunkDraft,
  buildChunks,
  hashTaskSource,
  sha256,
} from './task-chunker';
import {
  EmbeddingProviderError,
  EmbeddingProvider,
} from './embedding.provider';

/** What the button and the task detail need to render. */
export interface TaskEmbeddingStateView {
  status: 'processing' | 'ready' | 'failed';
  chunkCount: number;
  embeddedAt: Date | null;
  isStale: boolean;
  error: string | null;
}

export interface SearchTasksOptions {
  query: string;
  limit?: number;
  boardId?: string;
  includeComments?: boolean;
  minScore?: number;
}

export interface SearchHit {
  reference: string | null;
  taskId: string;
  boardId: string;
  boardName: string;
  columnName: string;
  title: string;
  sourceType: string;
  heading: string | null;
  score: number;
  stale: boolean;
  excerpt: string;
}

export interface SearchTasksResult {
  results: SearchHit[];
  indexedTaskCount: number;
  hint?: string;
}

const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 25;
const DEFAULT_MIN_SCORE = 0.3;

/** Cap per ticket so one verbose card cannot fill the whole result set. */
const MAX_CHUNKS_PER_TASK = 3;

interface RawHit {
  taskId: string;
  boardId: string;
  sourceType: string;
  heading: string | null;
  content: string;
  score: string | number;
  reference: string | null;
  title: string;
  boardName: string;
  columnName: string;
}

@Injectable()
export class TaskEmbeddingService implements OnModuleInit {
  private readonly logger = new Logger(TaskEmbeddingService.name);

  constructor(
    @InjectRepository(KanbanTask)
    private readonly taskRepo: Repository<KanbanTask>,
    @InjectRepository(KanbanTaskComment)
    private readonly commentRepo: Repository<KanbanTaskComment>,
    @InjectRepository(KanbanBoard)
    private readonly boardRepo: Repository<KanbanBoard>,
    @InjectRepository(TaskEmbeddingChunk)
    private readonly chunkRepo: Repository<TaskEmbeddingChunk>,
    @InjectRepository(TaskEmbeddingState)
    private readonly stateRepo: Repository<TaskEmbeddingState>,
    private readonly dataSource: DataSource,
    private readonly projectsService: ProjectsService,
    private readonly provider: EmbeddingProvider,
  ) {}

  /**
   * TypeORM's @Index only understands the built-in access methods, so the HNSW
   * index has to be raw DDL. Failing here is not fatal: without pgvector the
   * rest of the app is unaffected and only embed/search misbehave, which is a
   * far better outcome than refusing to boot.
   */
  async onModuleInit(): Promise<void> {
    try {
      await this.dataSource.query(
        `CREATE INDEX IF NOT EXISTS idx_task_embedding_chunks_hnsw
           ON task_embedding_chunks USING hnsw (embedding vector_cosine_ops)`,
      );
    } catch (err) {
      this.logger.warn(
        `Could not create the vector index — semantic search will be unavailable. ` +
          `Install pgvector (apt install postgresql-16-pgvector) and restart. ` +
          `${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Index one ticket. Runs inline rather than on a queue: there is no queue in
   * this backend, and a ticket is one or two batched API calls with a user
   * waiting on the response.
   */
  async embedTask(
    projectId: string,
    boardId: string,
    taskId: string,
    userId: string,
  ): Promise<TaskEmbeddingStateView> {
    await this.projectsService.findOne(projectId, userId);
    const { task, comments } = await this.loadTask(projectId, boardId, taskId);

    const sourceHash = hashTaskSource(task, comments);
    const drafts = buildChunks(task, comments);

    await this.stateRepo.save(
      this.stateRepo.create({
        taskId,
        projectId,
        status: 'processing',
        error: null,
      }),
    );

    try {
      const vectors = await this.provider.embed(
        drafts.map((d) => d.embedText),
        'RETRIEVAL_DOCUMENT',
      );

      await this.replaceChunks(projectId, boardId, taskId, drafts, vectors);

      const state = await this.stateRepo.save(
        this.stateRepo.create({
          taskId,
          projectId,
          status: 'ready',
          sourceHash,
          chunkCount: drafts.length,
          model: this.provider.model,
          dimensions: this.provider.dimensions,
          error: null,
          embeddedAt: new Date(),
        }),
      );
      return { ...toView(state), isStale: false };
    } catch (err) {
      const message =
        err instanceof EmbeddingProviderError
          ? err.message
          : `Failed to embed the task: ${
              err instanceof Error ? err.message : String(err)
            }`;
      this.logger.error(`Embedding task ${taskId} failed: ${message}`);
      const state = await this.stateRepo.save(
        this.stateRepo.create({
          taskId,
          projectId,
          status: 'failed',
          error: message,
        }),
      );
      return { ...toView(state), isStale: false };
    }
  }

  /**
   * The indexing state of one ticket, with staleness resolved against the live
   * ticket. Null when it has never been indexed.
   */
  async getState(taskId: string): Promise<TaskEmbeddingStateView | null> {
    const state = await this.stateRepo.findOne({ where: { taskId } });
    if (!state) return null;

    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) return null;
    const comments = await this.loadComments([taskId]);

    return {
      ...toView(state),
      isStale:
        state.status === 'ready' &&
        state.sourceHash !== hashTaskSource(task, comments),
    };
  }

  async search(
    projectId: string,
    options: SearchTasksOptions,
  ): Promise<SearchTasksResult> {
    const query = (options.query ?? '').trim();
    if (!query) {
      return { results: [], indexedTaskCount: 0, hint: 'Provide a query.' };
    }

    const indexedTaskCount = await this.stateRepo.count({
      where: { projectId, status: 'ready' },
    });

    if (indexedTaskCount === 0) {
      return {
        results: [],
        indexedTaskCount: 0,
        hint: 'No tickets have been indexed for this project yet. Open a ticket in the web UI and click Embed to make it searchable.',
      };
    }

    const limit = clamp(options.limit ?? DEFAULT_LIMIT, 1, MAX_LIMIT);
    const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
    const includeComments = options.includeComments !== false;

    const vector = await this.provider.embedOne(query, 'RETRIEVAL_QUERY');

    // Over-fetch so the per-task cap and the score floor still leave `limit`
    // results to return.
    const raw: RawHit[] = await this.dataSource.query(
      `SELECT c."taskId", c."boardId", c."sourceType", c.heading, c.content,
              1 - (c.embedding <=> $1::vector) AS score,
              t.reference, t.title,
              b.name AS "boardName", col.name AS "columnName"
         FROM task_embedding_chunks c
         JOIN kanban_tasks t ON t.id = c."taskId"
         JOIN kanban_boards b ON b.id = c."boardId"
         JOIN kanban_columns col ON col.id = t."columnId"
        WHERE c."projectId" = $2
          AND ($3::uuid IS NULL OR c."boardId" = $3::uuid)
          AND ($4::boolean OR c."sourceType" <> 'comment')
        ORDER BY c.embedding <=> $1::vector
        LIMIT $5`,
      [
        toVectorLiteral(vector),
        projectId,
        options.boardId ?? null,
        includeComments,
        limit * MAX_CHUNKS_PER_TASK + limit,
      ],
    );

    const perTask = new Map<string, number>();
    const kept: RawHit[] = [];
    for (const hit of raw) {
      const score = Number(hit.score);
      if (score < minScore) continue;
      const seen = perTask.get(hit.taskId) ?? 0;
      if (seen >= MAX_CHUNKS_PER_TASK) continue;
      perTask.set(hit.taskId, seen + 1);
      kept.push(hit);
      if (kept.length >= limit) break;
    }

    const stale = await this.resolveStaleness([...perTask.keys()]);

    return {
      results: kept.map((hit) => ({
        reference: hit.reference,
        taskId: hit.taskId,
        boardId: hit.boardId,
        boardName: hit.boardName,
        columnName: hit.columnName,
        title: hit.title,
        sourceType: hit.sourceType,
        heading: hit.heading,
        score: Number(Number(hit.score).toFixed(4)),
        stale: stale.has(hit.taskId),
        excerpt: hit.content,
      })),
      indexedTaskCount,
    };
  }

  /**
   * Which of these tickets have changed since they were indexed. Batched into
   * three queries rather than re-hashing per hit.
   */
  private async resolveStaleness(taskIds: string[]): Promise<Set<string>> {
    const stale = new Set<string>();
    if (taskIds.length === 0) return stale;

    const [tasks, comments, states] = await Promise.all([
      this.taskRepo.find({ where: { id: In(taskIds) } }),
      this.loadComments(taskIds),
      this.stateRepo.find({ where: { taskId: In(taskIds) } }),
    ]);

    const byTask = new Map(states.map((s) => [s.taskId, s]));
    const commentsByTask = new Map<string, KanbanTaskComment[]>();
    for (const comment of comments) {
      const list = commentsByTask.get(comment.taskId) ?? [];
      list.push(comment);
      commentsByTask.set(comment.taskId, list);
    }

    for (const task of tasks) {
      const state = byTask.get(task.id);
      if (!state) continue;
      const live = hashTaskSource(task, commentsByTask.get(task.id) ?? []);
      if (state.sourceHash !== live) stale.add(task.id);
    }
    return stale;
  }

  /**
   * Swap a task's chunks in one transaction, so a failure part-way through
   * cannot leave the ticket indexed as a mix of two versions.
   */
  private async replaceChunks(
    projectId: string,
    boardId: string,
    taskId: string,
    drafts: ChunkDraft[],
    vectors: number[][],
  ): Promise<void> {
    const model = this.provider.model;
    await this.dataSource.transaction(async (manager) => {
      await manager.delete(TaskEmbeddingChunk, { taskId });
      if (drafts.length === 0) return;
      await manager.insert(
        TaskEmbeddingChunk,
        drafts.map((draft, index) => ({
          projectId,
          taskId,
          boardId,
          sourceType: draft.sourceType,
          sourceId: draft.sourceId,
          chunkIndex: draft.chunkIndex,
          heading: draft.heading,
          content: draft.content,
          contentHash: sha256(draft.embedText),
          embedding: vectors[index],
          model,
        })),
      );
    });
  }

  private async loadTask(
    projectId: string,
    boardId: string,
    taskId: string,
  ): Promise<{ task: KanbanTask; comments: KanbanTaskComment[] }> {
    const board = await this.boardRepo.findOne({
      where: { id: boardId, projectId },
    });
    if (!board) throw new NotFoundException('Board not found');

    const task = await this.taskRepo.findOne({
      where: { id: taskId, boardId },
    });
    if (!task) throw new NotFoundException('Task not found');

    return { task, comments: await this.loadComments([taskId]) };
  }

  /**
   * `kind: 'message'` only. A comment the AI left to explain why it could not
   * answer is a status report, not knowledge about the ticket — indexing one
   * would put "the workspace has no clone" into search results forever.
   */
  private loadComments(taskIds: string[]): Promise<KanbanTaskComment[]> {
    return this.commentRepo.find({
      where: { taskId: In(taskIds), kind: 'message' },
      order: { createdAt: 'ASC' },
    });
  }
}

function toView(
  state: TaskEmbeddingState,
): Omit<TaskEmbeddingStateView, 'isStale'> & { isStale: boolean } {
  return {
    status: state.status,
    chunkCount: state.chunkCount ?? 0,
    embeddedAt: state.embeddedAt ?? null,
    error: state.error ?? null,
    isStale: false,
  };
}

/** pgvector's text input format, which is also what a bound parameter accepts. */
function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(',')}]`;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(Math.trunc(value), min), max);
}
