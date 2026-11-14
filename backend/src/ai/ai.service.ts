import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import {
  ChatSession,
  VISIBLE_CHAT_SOURCES,
  type ChatSessionSource,
} from '../entities/chat-session.entity';
import { ChatMessage } from '../entities/chat-message.entity';
import { Project } from '../entities/project.entity';
import { ToolCall } from '../entities/tool-call.entity';
import { SlackWorkspace } from '../entities/slack-workspace.entity';
import { AnthropicEngine } from './engine/anthropic.engine';
import { ConfigurableAgent } from './agents/configurable-agent';
import { AgentsService, type AgentMetadata } from './agents/agents.service';
import {
  readFileTool,
  readFilesTool,
  listDirectoryTool,
  searchCodeTool,
  writeDocumentTool,
  readFeatureTool,
} from './tools/file-tools';
import { createKanbanManageTool } from './tools/kanban-tools';
import { createSlackFetchHistoryTool } from './tools/slack-tools';
import { webFetchTool } from './tools/web-fetch.tool';
import { listImportsTool } from './tools/list-imports.tool';
import type { AITool } from './tools/tool.interface';
import type { AIEngine, StreamEvent } from './engine/ai-engine.interface';
import { KanbanService } from '../kanban/kanban.service';
import { BoardWorkspaceResolver } from '../projects/board-workspace-resolver';
import { BoardWorkspaces } from '../projects/board-workspaces';
import {
  NO_CLONED_REPO_MESSAGE,
  boardWriteRefusal,
  formatBoardReposForPrompt,
  formatRepositoriesTemplateValue,
  type BoardWorkspace,
} from '../common/board-workspace';
import { resolveSafeWritePath } from './tools/path-sandbox';
import type { TemplateVariableKey } from './agents/template-variables';

/** What the chat stream says for a session with no board. */
export const PICK_BOARD_MESSAGE = 'Pick a board for this chat.';

/**
 * The cache-key segment of the legacy project-folder scope, in the place a
 * board id sits for a board scope. Board ids are UUIDs, so it cannot clash.
 */
const PROJECT_FOLDER_SCOPE = 'project-folder';

/**
 * Where an agent runs and what it is told about it. Engines and agents are
 * cached per `${key}:${agentId}`, where `key` is `${projectId}:${boardId}`
 * for a board — or `${projectId}:project-folder` for the legacy folder.
 */
interface AgentScope {
  key: string;
  projectId: string;
  workspaceRoot: string;
  vars: Partial<Record<TemplateVariableKey, string>>;
  /** Appended to every agent's system prompt in this scope. */
  workspaceNote: string | null;
  /**
   * What the folder held when this scope was read. A cached agent built
   * under a different fingerprint describes an older workspace and is
   * rebuilt, so the cache never outlives a missed change event.
   */
  fingerprint: string;
}

interface CachedAgent {
  agent: ConfigurableAgent;
  fingerprint: string;
}

function boardWorkspaceFingerprint(ws: BoardWorkspace): string {
  const repos = ws.repos
    .map(
      (r) =>
        `${r.folder ?? ''}:${r.repositoryId}:${r.cloned ? 1 : 0}:${r.branch ?? ''}`,
    )
    .sort();
  return [ws.root, ws.boardName, ...repos].join('|');
}

const CONTEXT_DIR = '.aiprojectmanager';
const FEATURES_FILE = 'features.json';

export type ContextStreamEvent =
  | StreamEvent
  | { type: 'saved'; docKey: string; path: string; content: string };

export interface FeatureSubModule {
  id: string;
  name: string;
  fileHints?: string[];
}

export interface ProjectFeature {
  id: string;
  name: string;
  subModules: FeatureSubModule[];
}

export type FeatureStreamEvent =
  StreamEvent | { type: 'features'; features: ProjectFeature[] };

interface RawSubModule {
  name: string;
  fileHints?: string[];
}

interface RawFeature {
  name: string;
  subModules: RawSubModule[];
}

const FEATURES_DISCOVERY_PROMPT = [
  'Discover the major features and sub-modules of this project. Explore the',
  'workspace with your tools — inspect routes, pages, controllers, middleware,',
  'DTOs, services — never guess.',
  '',
  'For EACH sub-module, you must WRITE an entry point trace file using',
  'write_document. The path: .aiprojectmanager/features/<feature-name>/<submodule-name>.md',
  '(slugify names: lowercase, hyphens, e.g. "authentication/login.md").',
  '',
  'Each file must trace the FULL execution path with real file paths:',
  '',
  'For BACKEND (API endpoints):',
  '  POST /api/example',
  '    → routes/api.php:42',
  '    → app/Http/Middleware/AuthMiddleware.php',
  '    → app/Http/Requests/ExampleRequest.php (fields: name, email)',
  '    → app/Http/Controllers/ExampleController.php:18 (store method)',
  '    → returns app/Http/Resources/ExampleResource.php (JSON: id, name)',
  '',
  'For FRONTEND (pages):',
  '  app/(auth)/login/page.tsx (Login page)',
  '    ├─ POST /api/auth/login',
  '    │    → api/auth/login/route.ts:8',
  '    │    → auth.controller.ts:25 (login)',
  '    │    → returns { access_token, user }',
  '    └─ GET /api/auth/me',
  '         → auth.controller.ts:40 (me)',
  '         → returns UserDto { id, name }',
  '',
  'AFTER writing all trace files, output the feature list as JSON:',
  '{',
  '  "features": [',
  '    { "name": "Feature", "subModules": [',
  '      { "name": "SubModule", "fileHints": ["path/to/file"] }',
  '    ]}',
  '  ]',
  '}',
  '',
  'RULES:',
  '- Use write_document for EVERY sub-module. Do not skip any.',
  '- File paths must be relative, real, observed.',
  '- Feature/sub-module names: short, Title Case.',
  '- JSON must be valid. No code fence, no prose around it.',
].join('\n');

interface ContextDocDefinition {
  fileName: string;
  label: string;
  description: string;
  prompt: string;
}

const CONTEXT_DOCS: Record<string, ContextDocDefinition> = {
  'file-structure': {
    fileName: 'file-structure.md',
    label: 'File Structure',
    description:
      "The project's file and folder structure — whether it is a monorepo or polyrepo, the folder organization and naming conventions, where different kinds of files belong, and what each significant directory contains.",
    prompt: [
      'Your task is to LEARN and DOCUMENT the high-level file structure of this project.',
      'Explore the workspace with your tools (list_directory, read_file, search_code)',
      'before writing. Inspect real paths — never guess.',
      '',
      'The repository mode has been detected for you and provided below.',
      'Verify it by inspecting the workspace. If the backend directory is missing where',
      'expected or the structure contradicts the detected mode, note that in your answer.',
      '',
      'Produce a CONCISE Markdown document with EXACTLY these 3 sections, in this order:',
      '',
      '# File Structure',
      '',
      '## Monorepo or Polyrepo?',
      'State what the detected mode is, verify it against the actual filesystem, and',
      'give a one-line justification. A monorepo means a single repository contains both',
      'frontend and backend code. A polyrepo means the frontend repo was cloned first',
      'into the workspace root, and the backend repo was cloned into a `backend/`',
      'subdirectory of the frontend repo.',
      '',
      '## Top-Level Directory Map',
      'A directory tree of the TOP-LEVEL directories only. Give ONE short line describing',
      'the purpose of each DIRECTORY only.',
      '',
      'For a POLYREPO: go one level deep into the `backend/` directory as well — list',
      "the backend's top-level directories (e.g. `backend/src/`, `backend/test/`)",
      'alongside the workspace-root directories, at the same level of detail.',
      '',
      '## Top-Level Files',
      'Describe the files at the repository ROOT. One line each.',
      '',
      'For a POLYREPO: also describe the top-level files inside `backend/`',
      '(e.g. `backend/package.json`, `backend/tsconfig.json`) at the same level of detail.',
      '',
      'STRICT RULES:',
      '- Do NOT use write_document or any file-writing tool. Output the Markdown',
      '  directly in your response.',
      '- Only the 3 sections above. No overview, no key observations, no preamble,',
      '  no closing remarks.',
      '- Do NOT describe or enumerate individual files nested inside directories — only',
      '  directories in the map, and only root-level files in "Top-Level Files".',
      '- Exception: for a polyrepo, also describe `backend/` top-level directories',
      '  and files as specified above.',
      '- Do NOT wrap the whole document in a code fence.',
      '- Use only real paths you observed, relative to the workspace root.',
      '- Keep every line concise — one line per directory, one line per file.',
    ].join('\n'),
  },
  'tech-stack': {
    fileName: 'tech-stack.md',
    label: 'Tech Stack',
    description:
      'The technologies powering the project — programming languages and their versions, frameworks and their versions, databases, ORMs, server/runtime requirements, and the third-party libraries used along with their purpose.',
    prompt: [
      'Your task is to DISCOVER and DOCUMENT the technology stack of this project.',
      'Explore the workspace with your tools (list_directory, read_file, search_code',
      ') before writing. Inspect real manifest and config files —',
      'e.g. package.json, requirements.txt, pyproject.toml, go.mod, composer.json,',
      'Gemfile, pom.xml, build.gradle, *.csproj, Dockerfile, lock files, .nvmrc,',
      'tsconfig, ORM/database config — never guess versions or dependencies.',
      '',
      'Produce a CONCISE Markdown document with EXACTLY these sections, in this order:',
      '',
      '# Tech Stack',
      '',
      '## Overview',
      'A short paragraph summarizing the overall stack and how the pieces fit together.',
      'If the project has separate apps (e.g. frontend/backend), note that each may have',
      'its own stack.',
      '',
      '## Languages',
      'A table of the programming languages used and their versions. Columns:',
      '`Language | Version | Where Used | Source`. Derive the version from real evidence',
      '(engines field, .nvmrc, runtime config, language directive in a manifest). If a',
      'version cannot be determined, write "unspecified" and say where it would normally',
      'be declared.',
      '',
      '## Frameworks',
      'A table of frameworks and major libraries that define the architecture and their',
      'versions. Columns: `Framework | Version | Purpose | Source`.',
      '',
      '## Database & ORM',
      'Describe the database(s) used and any ORM / data-access layer, with versions where',
      'available. If none is found, state that explicitly.',
      '',
      '## Server / Runtime Requirements',
      'Bullet points on runtime and server requirements you can infer — required runtime',
      'versions, package manager, containerization (Docker), ports, and any environment',
      'prerequisites. If something is not determinable, say so briefly instead of guessing.',
      '',
      '## Third-Party Libraries',
      'A table of notable third-party libraries (exclude the frameworks already listed and',
      'trivial utilities). Columns: `Library | Version | Purpose`. Group by app if the',
      'project has multiple (use a short sub-heading per app).',
      '',
      'STRICT RULES:',
      '- Do NOT use write_document or any file-writing tool. Output the Markdown',
      '  directly in your response.',
      '- Base every version and dependency on real files you read; cite the file in the',
      '  Source column where a column exists.',
      '- Keep it high-level and concise. No extra sections, no preamble, no closing',
      '  remarks, and do NOT wrap the whole document in a code fence.',
      '- Use only real paths and values you observed, relative to the workspace root.',
    ].join('\n'),
  },
};

export function getContextDocDefinition(
  docKey: string,
): ContextDocDefinition | null {
  return CONTEXT_DOCS[docKey] ?? null;
}
import { resolveWorkspaceRoot } from '../common/workspace-path';
import * as path from 'path';
import * as fs from 'fs';

@Injectable()
export class AiService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiService.name);
  private readonly engines = new Map<string, AIEngine>();
  private readonly agents = new Map<string, CachedAgent>();
  private unsubscribeBoardChanges: (() => void) | null = null;

  constructor(
    @InjectRepository(ChatSession)
    private readonly sessionRepo: Repository<ChatSession>,
    @InjectRepository(ChatMessage)
    private readonly messageRepo: Repository<ChatMessage>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(ToolCall)
    private readonly toolCallRepo: Repository<ToolCall>,
    @InjectRepository(SlackWorkspace)
    private readonly slackWorkspaceRepo: Repository<SlackWorkspace>,
    private readonly configService: ConfigService,
    private readonly agentsService: AgentsService,
    private readonly kanbanService: KanbanService,
    private readonly boardWorkspaces: BoardWorkspaceResolver,
    private readonly boardClones: BoardWorkspaces,
  ) {}

  onModuleInit(): void {
    // A clone starting, finishing or being deleted changes what a cached
    // agent's prompt says the workspace holds; drop that board's agents so
    // the next message rebuilds them. Covers board delete and a changed
    // repository set too — both go through the clone service.
    this.unsubscribeBoardChanges = this.boardClones.onWorkspaceChange(
      (boardId) => {
        void this.shutdownBoard(boardId).catch((err) => {
          this.logger.warn(
            `Could not clear cached agents for board ${boardId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
        });
      },
    );
  }

  onModuleDestroy(): void {
    this.unsubscribeBoardChanges?.();
    this.unsubscribeBoardChanges = null;
  }

  /**
   * `<base>/<projectId>` — the legacy project folder. Only feature
   * documentation and the project context docs still read it; every chat and
   * task AI path reads a board workspace instead.
   */
  private resolveProjectFolderRoot(projectId: string): string {
    return resolveWorkspaceRoot(
      this.configService.get<string>('WORKSPACE_ROOT'),
      projectId,
    );
  }

  private boardScope(projectName: string, ws: BoardWorkspace): AgentScope {
    return {
      key: `${ws.projectId}:${ws.boardId}`,
      projectId: ws.projectId,
      workspaceRoot: ws.root,
      vars: {
        projectName,
        workspaceRoot: ws.root,
        boardName: ws.boardName,
        repositories: formatRepositoriesTemplateValue(ws.repos),
      },
      workspaceNote: [
        '\n\n---\n## WORKSPACE\n',
        `This conversation belongs to the board "${ws.boardName}". Its`,
        `workspace root (${ws.root}) holds one folder per repository, and`,
        'every path you read or quote is relative to the workspace root,',
        'starting with the repository folder.',
        '',
        formatBoardReposForPrompt(ws.repos),
      ].join('\n'),
      fingerprint: boardWorkspaceFingerprint(ws),
    };
  }

  private projectFolderScope(
    projectId: string,
    projectName: string,
  ): AgentScope {
    const root = this.resolveProjectFolderRoot(projectId);
    return {
      key: `${projectId}:${PROJECT_FOLDER_SCOPE}`,
      projectId,
      workspaceRoot: root,
      vars: { projectName, workspaceRoot: root },
      workspaceNote: null,
      fingerprint: root,
    };
  }

  /**
   * The key for whichever Anthropic-compatible endpoint ANTHROPIC_BASE_URL
   * points at — DeepSeek in this deployment, Anthropic itself if the base URL
   * is left unset. DEEPSEEK_API_KEY is still read as a fallback so existing
   * .env files keep working.
   */
  private getApiKey(): string {
    return (
      this.configService.get<string>('ANTHROPIC_API_KEY', '') ||
      this.configService.get<string>('DEEPSEEK_API_KEY', '')
    );
  }

  private toolMapReady = false;

  private ensureToolMap(): void {
    if (this.toolMapReady) return;

    const map = new Map<string, AITool>();
    map.set(readFileTool.name, readFileTool);
    map.set(readFilesTool.name, readFilesTool);
    map.set(listDirectoryTool.name, listDirectoryTool);
    map.set(searchCodeTool.name, searchCodeTool);
    map.set(writeDocumentTool.name, writeDocumentTool);
    map.set(readFeatureTool.name, readFeatureTool);
    const kanbanTool = createKanbanManageTool(
      this.kanbanService,
      this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000'),
    );
    map.set(kanbanTool.name, kanbanTool);
    const slackHistoryTool = createSlackFetchHistoryTool(
      this.sessionRepo,
      this.slackWorkspaceRepo,
      this.configService.get<string>(
        'ENCRYPTION_KEY',
        'default-key-32chars!!!',
      ),
    );
    map.set(slackHistoryTool.name, slackHistoryTool);
    map.set(webFetchTool.name, webFetchTool);
    map.set(listImportsTool.name, listImportsTool);
    this.agentsService.setToolMap(map);
    this.toolMapReady = true;
  }

  private getOrCreateEngine(
    scope: AgentScope,
    agentId: string,
    toolNames: string[],
    agentModel?: string | null,
    cache = true,
  ): AIEngine {
    const key = `${scope.key}:${agentId}`;
    const existing = this.engines.get(key);
    if (existing) return existing;

    this.ensureToolMap();

    const apiKey = this.getApiKey();
    // Set explicitly per environment rather than defaulted here: a silent
    // default would send the configured key to whichever vendor was hardcoded.
    // Unset means the SDK's own default, api.anthropic.com.
    const baseUrl = this.configService.get<string>('ANTHROPIC_BASE_URL');
    const model =
      agentModel ||
      this.configService.get<string>('AI_MODEL', 'deepseek-v4-pro');

    const engine = new AnthropicEngine({
      apiKey,
      baseUrl,
      model,
      tools: this.agentsService.resolveToolsFromNames(toolNames),
      workspaceRoot: scope.workspaceRoot,
      projectId: scope.projectId,
    });

    if (cache) this.engines.set(key, engine);
    return engine;
  }

  private async getOrCreateAgent(
    scope: AgentScope,
    agentId: string,
  ): Promise<ConfigurableAgent> {
    const key = `${scope.key}:${agentId}`;
    // Checked against the scope the caller just read, not only the change
    // events: a sweep or a change that landed during the `findOne` await
    // below would otherwise leave an agent describing the old folder cached.
    const existing = this.agents.get(key);
    if (existing && existing.fingerprint === scope.fingerprint) {
      return existing.agent;
    }

    this.ensureToolMap();

    const agentEntity = await this.agentsService.findOne(agentId);
    if (!agentEntity) {
      throw new Error(`Agent not found: ${agentId}`);
    }

    let systemPrompt = this.agentsService.resolveSystemPrompt(
      agentEntity,
      scope.vars,
    );

    systemPrompt = this.injectProjectContext(scope.workspaceRoot, systemPrompt);
    if (scope.workspaceNote) systemPrompt += scope.workspaceNote;

    const engine = this.getOrCreateEngine(
      scope,
      agentId,
      agentEntity.toolNames,
      agentEntity.model,
    );

    const agent = new ConfigurableAgent(engine, {
      name: agentEntity.name,
      description: agentEntity.description,
      systemPrompt,
      tools: this.agentsService.resolveTools(agentEntity),
    });
    this.agents.set(key, { agent, fingerprint: scope.fingerprint });
    return agent;
  }

  private injectProjectContext(
    workspaceRoot: string,
    systemPrompt: string,
  ): string {
    const contextDir = path.join(workspaceRoot, CONTEXT_DIR);
    const fileStructurePath = path.join(contextDir, 'file-structure.md');
    const techStackPath = path.join(contextDir, 'tech-stack.md');

    const fileStructure = fs.existsSync(fileStructurePath)
      ? fs.readFileSync(fileStructurePath, 'utf-8')
      : null;
    const techStack = fs.existsSync(techStackPath)
      ? fs.readFileSync(techStackPath, 'utf-8')
      : null;

    if (!fileStructure && !techStack) {
      return systemPrompt;
    }

    const parts: string[] = ['\n\n---\n## PROJECT CONTEXT\n'];

    if (fileStructure) {
      parts.push('### File Structure\n\n' + fileStructure);
    }
    if (techStack) {
      parts.push('### Tech Stack\n\n' + techStack);
    }

    return systemPrompt + parts.join('\n\n');
  }

  async listAgents(projectId?: string): Promise<AgentMetadata[]> {
    return this.agentsService.findAll(projectId);
  }

  /**
   * A new conversation on `boardId`, which must be a board of `projectId`
   * (404 otherwise). The board is fixed for the life of the session.
   */
  async createSession(
    projectId: string,
    boardId: string,
    title: string,
    agentId?: string,
    source: ChatSessionSource = 'web',
  ): Promise<ChatSession> {
    const board = await this.boardWorkspaces.findBoardInProject(
      projectId,
      boardId,
    );
    const resolvedAgentId = await this.agentsService.resolveAgentId(agentId);
    const session = this.sessionRepo.create({
      projectId,
      boardId: board.id,
      title: title.slice(0, 200),
      agentId: resolvedAgentId,
      source,
    });
    return this.sessionRepo.save(session);
  }

  /** The project's first board (oldest), or null when it has none. */
  firstBoardIdForProject(projectId: string): Promise<string | null> {
    return this.boardWorkspaces.firstBoardId(projectId);
  }

  /**
   * Backs the chat page's history sidebar, so it lists only the sources that
   * belong there — 'widget' conversations from the floating chat head are
   * deliberately excluded and reachable only by their own session id.
   * `boardId` narrows it to one board's conversations; `null` to the ones
   * with no board (their board was deleted), which the page shows read-only.
   */
  async getSessions(
    projectId: string,
    boardId?: string | null,
  ): Promise<ChatSession[]> {
    return this.sessionRepo.find({
      where: {
        projectId,
        source: In(VISIBLE_CHAT_SOURCES),
        ...(boardId === null
          ? { boardId: IsNull() }
          : boardId
            ? { boardId }
            : {}),
      },
      order: { updatedAt: 'DESC' },
    });
  }

  async getSession(
    sessionId: string,
    projectId: string,
  ): Promise<ChatSession | null> {
    return this.sessionRepo.findOne({
      where: { id: sessionId, projectId },
    });
  }

  async updateSessionAgent(
    sessionId: string,
    projectId: string,
    agentId: string,
  ): Promise<ChatSession> {
    const session = await this.sessionRepo.findOne({
      where: { id: sessionId, projectId },
    });
    if (!session) {
      throw new Error('Session not found');
    }

    const agent = await this.agentsService.findOneActive(agentId, projectId);
    if (!agent) {
      throw new Error(`Agent not found or inactive: ${agentId}`);
    }

    session.agentId = agent.id;
    return this.sessionRepo.save(session);
  }

  async getMessages(sessionId: string): Promise<ChatMessage[]> {
    return this.messageRepo.find({
      where: { sessionId },
      order: { createdAt: 'ASC' },
    });
  }

  async saveMessage(
    sessionId: string,
    role: 'user' | 'assistant',
    content: string,
    metadata?: Record<string, unknown> | null,
  ): Promise<ChatMessage> {
    const message = this.messageRepo.create({
      sessionId,
      role,
      content,
      metadata: metadata ?? null,
    });
    return this.messageRepo.save(message);
  }

  async *streamChat(
    sessionId: string,
    projectId: string,
    userMessage: string,
    userMessageMetadata?: Record<string, unknown> | null,
    systemSuffix?: string | null,
  ): AsyncIterable<StreamEvent> {
    const project = await this.projectRepo.findOne({
      where: { id: projectId },
    });

    if (!project) {
      throw new Error('Project not found');
    }

    const session = await this.sessionRepo.findOne({
      where: { id: sessionId, projectId },
    });
    if (!session) {
      throw new NotFoundException('Session not found');
    }
    // Never the project folder: a session reads its own board or nothing.
    // NULL means its board was deleted (or it predates boards on a project
    // that had none); the board cannot be changed, so start a new chat.
    if (!session.boardId) {
      throw new BadRequestException(PICK_BOARD_MESSAGE);
    }
    const workspace = await this.boardWorkspaces.resolveBoardWorkspace(
      projectId,
      session.boardId,
    );
    const scope = this.boardScope(project.name, workspace);
    const agentId = await this.agentsService.resolveAgentId(session.agentId);

    const agent = await this.getOrCreateAgent(scope, agentId);

    await this.saveMessage(
      sessionId,
      'user',
      userMessage,
      userMessageMetadata ?? null,
    );

    const allMessages = await this.getMessages(sessionId);
    const priorMessages = allMessages.slice(0, -1);

    const history = priorMessages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    let fullTextResponse = '';
    const toolCalls: { name: string; input: Record<string, unknown> }[] = [];
    const isFirstExchange = priorMessages.length === 0;

    const agentEntity = await this.agentsService.findOne(agentId);
    const isDebugLogging = agentEntity?.isDebugLogging ?? false;

    try {
      let currentToolCallId: string | null = null;

      for await (const event of agent.generateStream(userMessage, history, {
        temperature: 0.7,
        // Per-request, so it never reaches the cached agent's own prompt.
        systemSuffix: systemSuffix ?? undefined,
      })) {
        if (event.type === 'text') {
          fullTextResponse += event.content;
        } else if (event.type === 'tool_call') {
          toolCalls.push({ name: event.name, input: event.input });

          if (isDebugLogging) {
            const tc = this.toolCallRepo.create({
              sessionId,
              toolName: event.name,
              input: event.input,
              stepIndex: toolCalls.length - 1,
              status: 'running',
            });
            const saved = await this.toolCallRepo.save(tc);
            currentToolCallId = saved.id;
          }
        } else if (event.type === 'tool_progress') {
          if (isDebugLogging) {
            const runningTc = await this.toolCallRepo.findOne({
              where: { sessionId, status: 'running', toolName: event.toolName },
              order: { startedAt: 'DESC' },
            });

            if (runningTc) {
              await this.toolCallRepo.update(runningTc.id, {
                output: event.content,
                status: 'success',
                completedAt: new Date(),
                durationMs:
                  Date.now() - new Date(runningTc.startedAt).getTime(),
              });
            }
          }
        }
        yield event;
      }
    } finally {
      if (fullTextResponse || toolCalls.length > 0) {
        const savedMessage = await this.saveMessage(
          sessionId,
          'assistant',
          fullTextResponse,
          toolCalls.length > 0 ? { toolCalls } : null,
        );

        if (isDebugLogging && savedMessage) {
          await this.toolCallRepo
            .createQueryBuilder()
            .update(ToolCall)
            .set({ messageId: savedMessage.id })
            .where('sessionId = :sessionId', { sessionId })
            .andWhere('messageId IS NULL')
            .execute();
        }
      }

      await this.sessionRepo.update(sessionId, { updatedAt: new Date() });
    }

    if (isFirstExchange && fullTextResponse.trim()) {
      try {
        // Not cached when missing: a clone may have cleared this board's
        // cache mid-stream, and a tool-less engine cached here would then be
        // handed to the next agent built for it.
        const engine = this.getOrCreateEngine(scope, agentId, [], null, false);
        const title = await engine.generateTitle(
          userMessage,
          fullTextResponse,
          project.name,
        );
        const cleanTitle = title.replace(/^["']|["']$/g, '').slice(0, 200);
        await this.sessionRepo.update(sessionId, { title: cleanTitle });
        yield { type: 'title', content: cleanTitle };
      } catch (err) {
        this.logger.warn(
          `Failed to generate AI title: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  /**
   * Writes a Markdown file into a board's workspace, relative to its root.
   * Refuses the clone's own bookkeeping (manifest, log folder, the root
   * AGENTS.md) and any path outside the root. 400 when nothing is cloned:
   * an uncloned board has no folder, and making one here would leave a
   * folder the clone later wipes and the sweep never recognises.
   */
  async saveFile(
    projectId: string,
    boardId: string,
    filePath: string,
    content: string,
  ): Promise<{ path: string }> {
    if (!filePath.endsWith('.md')) {
      throw new BadRequestException('Only .md files can be saved');
    }

    if (filePath.includes('..')) {
      throw new BadRequestException('Path traversal not allowed');
    }

    const cleanPath = filePath.replace(/^[/\\]+/, '');
    const refusal = boardWriteRefusal(cleanPath);
    if (refusal) {
      throw new BadRequestException(refusal);
    }

    const workspace = await this.boardWorkspaces.resolveBoardWorkspace(
      projectId,
      boardId,
    );
    if (workspace.clonedRepos.length === 0) {
      throw new BadRequestException(NO_CLONED_REPO_MESSAGE);
    }
    let absolutePath: string;
    try {
      // Follows symlinks, so a link committed in a cloned repo cannot carry
      // the write into another board's folder.
      absolutePath = resolveSafeWritePath(workspace.root, cleanPath);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : String(err),
      );
    }

    fs.writeFileSync(absolutePath, content, 'utf-8');
    this.logger.log(`Saved file: ${absolutePath}`);

    return { path: cleanPath };
  }

  /**
   * Only for `streamLearnContext`, which still runs in the legacy project
   * folder — the one place `repositoryMode` still describes the layout. Board
   * agents are told their repositories by `boardScope` instead.
   */
  private buildContextPrompt(
    def: ContextDocDefinition,
    project: Project,
    workspaceRoot: string,
  ): string {
    if (def.fileName !== 'file-structure.md') {
      return def.prompt;
    }

    const backendDir = path.join(workspaceRoot, 'backend');
    const backendExists = fs.existsSync(backendDir);

    let repoMode: string;
    if (project.repositoryMode === 'dual') {
      repoMode = 'polyrepo';
    } else {
      repoMode = 'monorepo';
    }

    const repoContext = [
      `DETECTED REPOSITORY MODE: ${repoMode}`,
      project.repositoryMode === 'dual'
        ? `- Frontend repository is cloned into the workspace root.`
        : '',
      project.repositoryMode === 'dual'
        ? `- Backend repository is expected to be cloned into a \`backend/\` subdirectory.`
        : '',
      project.repositoryMode === 'dual'
        ? `- Verify the \`backend/\` directory ${backendExists ? 'exists at `backend/`' : 'is MISSING — it should be at `backend/`'}.`
        : '',
      project.repositoryMode === 'single'
        ? `- A single repository contains all code (frontend and backend together).`
        : '',
      '',
    ]
      .filter(Boolean)
      .join('\n');

    return repoContext + '\n' + def.prompt;
  }

  getContextDoc(
    projectId: string,
    docKey: string,
  ): { docKey: string; path: string; content: string | null } {
    const def = getContextDocDefinition(docKey);
    if (!def) {
      throw new Error(`Unknown context document: ${docKey}`);
    }

    const workspaceRoot = this.resolveProjectFolderRoot(projectId);
    const relPath = path.posix.join(CONTEXT_DIR, def.fileName);
    const absolutePath = path.join(workspaceRoot, CONTEXT_DIR, def.fileName);

    if (!fs.existsSync(absolutePath)) {
      return { docKey, path: relPath, content: null };
    }

    return {
      docKey,
      path: relPath,
      content: fs.readFileSync(absolutePath, 'utf-8'),
    };
  }

  async *streamLearnContext(
    projectId: string,
    docKey: string,
  ): AsyncIterable<ContextStreamEvent> {
    const def = getContextDocDefinition(docKey);
    if (!def) {
      throw new Error(`Unknown context document: ${docKey}`);
    }

    const project = await this.projectRepo.findOne({
      where: { id: projectId },
    });
    if (!project) {
      throw new Error('Project not found');
    }

    const workspaceRoot = this.resolveProjectFolderRoot(projectId);
    if (!fs.existsSync(workspaceRoot)) {
      throw new Error(
        'Project workspace not found. Clone the repositories first.',
      );
    }

    // Project folder on purpose: the context docs move to boards in a later
    // slice, together with the project context screen that drives them.
    const agent = await this.getOrCreateAgent(
      this.projectFolderScope(projectId, project.name),
      this.configService.get<string>('LEARN_AGENT_ID', 'project-assistant'),
    );

    const prompt = this.buildContextPrompt(def, project, workspaceRoot);

    let fullText = '';
    for await (const event of agent.generateStream(prompt, [], {
      temperature: 0.3,
      maxTokens: 8192,
    })) {
      if (event.type === 'text') {
        fullText += event.content;
      }
      yield event;
    }

    const markdown = this.normalizeMarkdown(fullText);
    const relPath = this.writeContextDoc(projectId, def, markdown);
    this.upsertAgentsMdReference(projectId);

    yield { type: 'saved', docKey, path: relPath, content: markdown };
  }

  getProjectFeatures(projectId: string): { features: ProjectFeature[] } {
    const workspaceRoot = this.resolveProjectFolderRoot(projectId);
    const absolutePath = path.join(workspaceRoot, CONTEXT_DIR, FEATURES_FILE);

    if (!fs.existsSync(absolutePath)) {
      return { features: [] };
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(absolutePath, 'utf-8')) as {
        features?: ProjectFeature[];
      };
      return { features: parsed.features ?? [] };
    } catch {
      return { features: [] };
    }
  }

  async *streamDiscoverFeatures(
    projectId: string,
  ): AsyncIterable<FeatureStreamEvent> {
    const project = await this.projectRepo.findOne({
      where: { id: projectId },
    });
    if (!project) {
      throw new Error('Project not found');
    }

    const workspaceRoot = this.resolveProjectFolderRoot(projectId);
    if (!fs.existsSync(workspaceRoot)) {
      throw new Error(
        'Project workspace not found. Clone the repositories first.',
      );
    }

    // Project folder on purpose, like `streamLearnContext`.
    const agent = await this.getOrCreateAgent(
      this.projectFolderScope(projectId, project.name),
      this.configService.get<string>('LEARN_AGENT_ID', 'project-assistant'),
    );

    let fullText = '';
    for await (const event of agent.generateStream(
      FEATURES_DISCOVERY_PROMPT,
      [],
      { temperature: 0.3, maxTokens: 8192 },
    )) {
      if (event.type === 'text') {
        fullText += event.content;
      }
      yield event;
    }

    const features = this.parseFeaturesJson(projectId, fullText);
    this.writeFeaturesFile(projectId, features);

    yield { type: 'features', features };
  }

  private parseFeaturesJson(projectId: string, raw: string): ProjectFeature[] {
    let text = raw.trim();

    this.writeFeaturesDebug(projectId, raw);
    this.logger.log(
      `Feature discovery raw output: ${text.length} chars. ` +
        `Head: ${JSON.stringify(text.slice(0, 300))} … ` +
        `Tail: ${JSON.stringify(text.slice(-300))}`,
    );

    if (!text) {
      throw new Error(
        'The assistant returned no output. It may have run out of steps while ' +
          'exploring the codebase — please try again.',
      );
    }

    if (text.includes('[Maximum tool calls reached')) {
      throw new Error(
        'The assistant ran out of exploration steps before producing the ' +
          'feature list. Please try discovering again.',
      );
    }

    const fence = text.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
    if (fence && fence[1].includes('{')) {
      text = fence[1].trim();
    }

    const rawFeatures = this.extractRawFeatures(text);
    if (rawFeatures.length === 0) {
      throw new Error(
        'The assistant did not return a recognizable feature list. Please try ' +
          'discovering again.',
      );
    }

    const usedIds = new Set<string>();
    return rawFeatures
      .filter((f) => f && typeof f.name === 'string' && f.name.trim())
      .map((f) => {
        const subUsed = new Set<string>();
        return {
          id: this.uniqueId(this.slugify(f.name), usedIds),
          name: f.name.trim(),
          subModules: (f.subModules ?? [])
            .filter((s) => s && typeof s.name === 'string' && s.name.trim())
            .map((s) => ({
              id: this.uniqueId(this.slugify(s.name), subUsed),
              name: s.name.trim(),
              fileHints: (s.fileHints ?? [])
                .filter((h) => typeof h === 'string' && h.trim())
                .map((h) => h.trim()),
            })),
        };
      });
  }

  private extractRawFeatures(text: string): RawFeature[] {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end !== -1 && end > start) {
      try {
        const parsed = JSON.parse(text.slice(start, end + 1)) as {
          features?: {
            name?: string;
            subModules?: (string | { name?: string; fileHints?: string[] })[];
          }[];
        };
        const features: RawFeature[] = (parsed.features ?? [])
          .filter((f) => f && typeof f.name === 'string')
          .map((f) => ({
            name: f.name as string,
            subModules: (Array.isArray(f.subModules) ? f.subModules : []).map(
              (s) =>
                typeof s === 'string'
                  ? { name: s, fileHints: [] }
                  : {
                      name: s?.name ?? '',
                      fileHints: Array.isArray(s?.fileHints) ? s.fileHints : [],
                    },
            ),
          }));
        if (features.length > 0) {
          return features;
        }
      } catch {
        this.logger.warn(
          'Feature discovery: JSON parse failed, falling back to markdown outline.',
        );
      }
    }

    return this.parseFeaturesMarkdown(text);
  }

  private parseFeaturesMarkdown(text: string): RawFeature[] {
    const stripMd = (s: string) =>
      s
        .replace(/^\*\*|\*\*$/g, '')
        .replace(/`/g, '')
        .replace(/:\s*$/, '')
        .trim();
    const bulletRe = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*\S)\s*$/;
    const headingRe = /^#{1,6}\s+(.*\S)\s*$/;

    const features: RawFeature[] = [];
    let current: RawFeature | null = null;
    let currentFromHeading = false;

    for (const rawLine of text.split('\n')) {
      if (!rawLine.trim()) continue;

      const heading = rawLine.match(headingRe);
      if (heading) {
        current = { name: stripMd(heading[1]), subModules: [] };
        currentFromHeading = true;
        features.push(current);
        continue;
      }

      const bullet = rawLine.match(bulletRe);
      if (!bullet) continue;

      const indent = bullet[1].replace(/\t/g, '  ').length;
      const content = stripMd(bullet[2]);
      if (!content) continue;

      if (indent > 0 && current) {
        current.subModules.push({ name: content, fileHints: [] });
      } else if (indent === 0 && current && currentFromHeading) {
        // Feature came from a heading; flat bullets under it are its sub-modules.
        current.subModules.push({ name: content, fileHints: [] });
      } else {
        // A new top-level feature defined by a bullet.
        current = { name: content, subModules: [] };
        currentFromHeading = false;
        features.push(current);
      }
    }

    return features.filter((f) => f.name);
  }

  private slugify(text: string): string {
    return slugify(text);
  }

  private uniqueId(base: string, used: Set<string>): string {
    return uniqueId(base, used);
  }

  /**
   * `<base>/<projectId>`, the legacy project folder. For feature
   * documentation only, until it moves to board workspaces; nothing new
   * should use it.
   */
  public getProjectFolderRoot(projectId: string): string {
    return this.resolveProjectFolderRoot(projectId);
  }

  /**
   * An agent running in the board's workspace (its cloned repositories), as
   * chat uses. 404 when the board is not in the project.
   */
  public async createAgent(
    projectId: string,
    boardId: string,
    agentId: string,
  ): Promise<ConfigurableAgent> {
    const project = await this.projectRepo.findOne({
      where: { id: projectId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    const workspace = await this.boardWorkspaces.resolveBoardWorkspace(
      projectId,
      boardId,
    );
    return this.getOrCreateAgent(
      this.boardScope(project.name, workspace),
      agentId,
    );
  }

  /**
   * An agent running in the legacy project folder. For feature
   * documentation only, until it moves to board workspaces.
   */
  public async createProjectFolderAgent(
    projectId: string,
    projectName: string,
    agentId: string,
  ): Promise<ConfigurableAgent> {
    return this.getOrCreateAgent(
      this.projectFolderScope(projectId, projectName),
      agentId,
    );
  }

  private writeFeaturesDebug(projectId: string, raw: string): void {
    try {
      const workspaceRoot = this.resolveProjectFolderRoot(projectId);
      const dir = path.join(workspaceRoot, CONTEXT_DIR);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(path.join(dir, '.features-debug.txt'), raw, 'utf-8');
    } catch {
      // best-effort debug artifact; ignore failures
    }
  }

  private writeFeaturesFile(
    projectId: string,
    features: ProjectFeature[],
  ): void {
    const workspaceRoot = this.resolveProjectFolderRoot(projectId);
    const dir = path.join(workspaceRoot, CONTEXT_DIR);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const absolutePath = path.join(dir, FEATURES_FILE);
    fs.writeFileSync(
      absolutePath,
      `${JSON.stringify({ features }, null, 2)}\n`,
      'utf-8',
    );
    this.logger.log(`Saved features file: ${absolutePath}`);
  }

  private normalizeMarkdown(raw: string): string {
    let text = raw.trim();
    const fenceMatch = text.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/);
    if (fenceMatch) {
      text = fenceMatch[1].trim();
    }
    return text;
  }

  private writeContextDoc(
    projectId: string,
    def: ContextDocDefinition,
    content: string,
  ): string {
    const workspaceRoot = this.resolveProjectFolderRoot(projectId);
    const dir = path.join(workspaceRoot, CONTEXT_DIR);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const absolutePath = path.join(dir, def.fileName);
    fs.writeFileSync(absolutePath, `${content}\n`, 'utf-8');
    this.logger.log(`Saved context doc: ${absolutePath}`);
    return path.posix.join(CONTEXT_DIR, def.fileName);
  }

  /**
   * Maintains the context-docs block in the LEGACY PROJECT FOLDER's AGENTS.md
   * only. A board root's AGENTS.md has a single owner, the board clone
   * (`BoardCloneService.generateAgentsMd`), which rewrites it on every clone;
   * this method never writes there, and `saveFile` / `write_document` refuse
   * that path, so the two never fight. When the context docs move to boards
   * the block has to become part of the clone's writer, not a second one.
   */
  private upsertAgentsMdReference(projectId: string): void {
    const workspaceRoot = this.resolveProjectFolderRoot(projectId);
    const contextDir = path.join(workspaceRoot, CONTEXT_DIR);
    const agentsPath = path.join(workspaceRoot, 'AGENTS.md');

    const generated = fs.existsSync(contextDir)
      ? fs
          .readdirSync(contextDir)
          .filter((f) => f.toLowerCase().endsWith('.md'))
          .sort()
      : [];

    const entries = generated.map((fileName) => {
      const docKey = fileName.replace(/\.md$/i, '');
      const def = getContextDocDefinition(docKey);
      const relPath = `./${CONTEXT_DIR}/${fileName}`;
      const description = def?.description ?? 'Generated project context.';
      return `- [\`${relPath}\`](${relPath}) — ${description}`;
    });

    const START = '<!-- aiprojectmanager:context:start -->';
    const END = '<!-- aiprojectmanager:context:end -->';
    const block = [
      START,
      '## Project Context (AI-generated)',
      '',
      'Context documents live in the relative `./' +
        CONTEXT_DIR +
        '/` directory:',
      '',
      ...entries,
      END,
    ].join('\n');

    let existing = fs.existsSync(agentsPath)
      ? fs.readFileSync(agentsPath, 'utf-8')
      : '';

    if (!existing.trim()) {
      existing = '# AGENTS.md\n';
    }

    const blockRegex = new RegExp(`${START}[\\s\\S]*?${END}`, 'm');

    let next: string;
    if (blockRegex.test(existing)) {
      next = existing.replace(blockRegex, block);
    } else {
      next = `${existing.replace(/\s*$/, '')}\n\n${block}\n`;
    }

    fs.writeFileSync(agentsPath, next, 'utf-8');
    this.logger.log(`Updated AGENTS.md context references: ${agentsPath}`);
  }

  async shutdownProject(projectId: string): Promise<void> {
    const prefix = `${projectId}:`;
    await this.dropCached((key) => key.startsWith(prefix));
  }

  /**
   * Forgets every cached engine and agent built for `boardId` (keys are
   * `${projectId}:${boardId}:${agentId}`), so the next message rebuilds its
   * prompt from what is on disk now. Called on every board workspace change.
   */
  async shutdownBoard(boardId: string): Promise<void> {
    await this.dropCached((key) => key.split(':')[1] === boardId);
  }

  private async dropCached(match: (key: string) => boolean): Promise<void> {
    // Agents first and synchronously, so nothing new picks up a stale one
    // while the engines below are shutting down.
    for (const key of [...this.agents.keys()]) {
      if (match(key)) this.agents.delete(key);
    }
    for (const [key, engine] of [...this.engines]) {
      if (!match(key)) continue;
      this.engines.delete(key);
      await engine.shutdown();
    }
  }
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'item'
  );
}

export function uniqueId(base: string, used: Set<string>): string {
  let id = base;
  let i = 2;
  while (used.has(id)) {
    id = `${base}-${i++}`;
  }
  used.add(id);
  return id;
}
