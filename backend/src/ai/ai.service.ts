import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { ChatSession } from '../entities/chat-session.entity';
import { ChatMessage } from '../entities/chat-message.entity';
import { Project } from '../entities/project.entity';
import { AnthropicEngine } from './engine/anthropic.engine';
import { ConfigurableAgent } from './agents/configurable-agent';
import {
  getAgentDefinition,
  listAgentMetadata,
  resolveAgentTools,
  setAgentToolMap,
  type AgentMetadata,
} from './agents/agent-registry';
import {
  readFileTool,
  listDirectoryTool,
  searchCodeTool,
  writeDocumentTool,
} from './tools/file-tools';
import {
  exploreCodebaseTool,
  initExploreCodebaseTool,
} from './tools/explore-codebase.tool';
import type { AITool } from './tools/tool.interface';
import type { AIEngine, StreamEvent } from './engine/ai-engine.interface';
import { runOpenCode, type OpenCodeRunEvent } from './opencode-runner';
import { runClaudeCode, type ClaudeRunEvent } from './claude-code-runner';
import { resolveWorkspaceRoot } from '../common/workspace-path';
import * as path from 'path';
import * as fs from 'fs';

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly engines = new Map<string, AIEngine>();
  private readonly agents = new Map<string, ConfigurableAgent>();

  constructor(
    @InjectRepository(ChatSession)
    private readonly sessionRepo: Repository<ChatSession>,
    @InjectRepository(ChatMessage)
    private readonly messageRepo: Repository<ChatMessage>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    private readonly configService: ConfigService,
  ) {}

  private resolveWorkspaceRoot(projectId: string): string {
    return resolveWorkspaceRoot(
      this.configService.get<string>('WORKSPACE_ROOT'),
      projectId,
    );
  }

  private getApiKey(): string {
    return this.configService.get<string>('DEEPSEEK_API_KEY', '');
  }

  private toolMapReady = false;

  private ensureToolMap(): void {
    const apiKey = this.getApiKey();
    if (!exploreCodebaseTool) {
      initExploreCodebaseTool(apiKey);
    }
    if (this.toolMapReady) return;

    const map = new Map<string, AITool>();
    map.set(readFileTool.name, readFileTool);
    map.set(listDirectoryTool.name, listDirectoryTool);
    map.set(searchCodeTool.name, searchCodeTool);
    map.set(writeDocumentTool.name, writeDocumentTool);
    map.set(exploreCodebaseTool.name, exploreCodebaseTool);
    setAgentToolMap(map);
    this.toolMapReady = true;
  }

  private getOrCreateEngine(projectId: string, agentId: string): AIEngine {
    const key = `${projectId}:${agentId}`;
    const existing = this.engines.get(key);
    if (existing) return existing;

    this.ensureToolMap();

    const apiKey = this.getApiKey();
    const baseUrl = this.configService.get<string>(
      'ANTHROPIC_BASE_URL',
      'https://api.deepseek.com/anthropic',
    );
    const model = this.configService.get<string>('AI_MODEL', 'deepseek-v4-pro');
    const workspaceRoot = this.resolveWorkspaceRoot(projectId);

    const engine = new AnthropicEngine({
      apiKey,
      baseUrl,
      model,
      tools: resolveAgentTools(agentId),
      workspaceRoot,
      deepseekApiKey: apiKey,
    });

    this.engines.set(key, engine);
    return engine;
  }

  private getOrCreateAgent(
    projectId: string,
    projectName: string,
    agentId: string,
  ): ConfigurableAgent {
    const key = `${projectId}:${agentId}`;
    const existing = this.agents.get(key);
    if (existing) return existing;

    this.ensureToolMap();

    const engine = this.getOrCreateEngine(projectId, agentId);
    const workspaceRoot = this.resolveWorkspaceRoot(projectId);
    const def = getAgentDefinition(agentId);

    const agent = new ConfigurableAgent(engine, {
      name: def.name,
      description: def.description,
      systemPrompt: def.systemPrompt(projectName, workspaceRoot),
      tools: resolveAgentTools(agentId),
    });
    this.agents.set(key, agent);
    return agent;
  }

  listAgents(): AgentMetadata[] {
    return listAgentMetadata();
  }

  async createSession(
    projectId: string,
    title: string,
    agentId?: string,
  ): Promise<ChatSession> {
    const session = this.sessionRepo.create({
      projectId,
      title: title.slice(0, 200),
      agentId: getAgentDefinition(agentId ?? '').id,
    });
    return this.sessionRepo.save(session);
  }

  async getSessions(projectId: string): Promise<ChatSession[]> {
    return this.sessionRepo.find({
      where: { projectId },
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
    const agentId = getAgentDefinition(session?.agentId ?? '').id;

    const agent = this.getOrCreateAgent(projectId, project.name, agentId);

    await this.saveMessage(sessionId, 'user', userMessage);

    const allMessages = await this.getMessages(sessionId);
    const priorMessages = allMessages.slice(0, -1);

    const history = priorMessages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    let fullTextResponse = '';
    const toolCalls: { name: string; input: Record<string, unknown> }[] = [];
    const isFirstExchange = priorMessages.length === 0;

    try {
      for await (const event of agent.generateStream(userMessage, history, {
        temperature: 0.7,
      })) {
        if (event.type === 'text') {
          fullTextResponse += event.content;
        } else if (event.type === 'tool_call') {
          toolCalls.push({ name: event.name, input: event.input });
        }
        yield event;
      }
    } finally {
      if (fullTextResponse || toolCalls.length > 0) {
        await this.saveMessage(
          sessionId,
          'assistant',
          fullTextResponse,
          toolCalls.length > 0 ? { toolCalls } : null,
        );
      }

      await this.sessionRepo.update(sessionId, { updatedAt: new Date() });
    }

    if (isFirstExchange && fullTextResponse.trim()) {
      try {
        const engine = this.getOrCreateEngine(projectId, agentId);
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

  streamOpenCode(
    projectId: string,
    prompt: string,
  ): AsyncIterable<OpenCodeRunEvent> {
    const workspaceRoot = this.resolveWorkspaceRoot(projectId);
    this.logger.log(
      `streamOpenCode: project=${projectId} workspace=${workspaceRoot}`,
    );
    return runOpenCode({
      workspaceRoot,
      apiKey: this.getApiKey(),
      model: this.configService.get<string>(
        'OPENCODE_MODEL',
        'deepseek/deepseek-v4-pro',
      ),
      prompt,
    });
  }

  streamClaudeCode(
    projectId: string,
    prompt: string,
  ): AsyncIterable<ClaudeRunEvent> {
    const workspaceRoot = this.resolveWorkspaceRoot(projectId);
    this.logger.log(
      `streamClaudeCode: project=${projectId} workspace=${workspaceRoot}`,
    );
    return runClaudeCode({
      workspaceRoot,
      apiKey: this.getApiKey(),
      baseUrl: this.configService.get<string>('ANTHROPIC_BASE_URL'),
      model: this.configService.get<string>(
        'CLAUDE_CODE_MODEL',
        this.configService.get<string>('AI_MODEL', 'deepseek-v4-pro'),
      ),
      prompt,
    });
  }

  saveFile(
    projectId: string,
    filePath: string,
    content: string,
  ): { path: string } {
    if (!filePath.endsWith('.md')) {
      throw new Error('Only .md files can be saved');
    }

    if (filePath.includes('..')) {
      throw new Error('Path traversal not allowed');
    }

    const cleanPath = filePath.replace(/^[/\\]+/, '');

    const lowerPath = cleanPath.toLowerCase();
    if (
      lowerPath.startsWith('frontend/') ||
      lowerPath.startsWith('backend/') ||
      lowerPath === 'frontend' ||
      lowerPath === 'backend'
    ) {
      throw new Error(
        'Cannot save files inside frontend/ or backend/ directories',
      );
    }

    const workspaceRoot = this.resolveWorkspaceRoot(projectId);
    const absolutePath = path.resolve(workspaceRoot, cleanPath);

    if (!absolutePath.startsWith(workspaceRoot)) {
      throw new Error('Path must be within the workspace');
    }

    const dir = path.dirname(absolutePath);

    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    fs.writeFileSync(absolutePath, content, 'utf-8');
    this.logger.log(`Saved file: ${absolutePath}`);

    return { path: cleanPath };
  }

  async shutdownProject(projectId: string): Promise<void> {
    const prefix = `${projectId}:`;
    for (const [key, engine] of this.engines) {
      if (key.startsWith(prefix)) {
        await engine.shutdown();
        this.engines.delete(key);
      }
    }
    for (const key of this.agents.keys()) {
      if (key.startsWith(prefix)) {
        this.agents.delete(key);
      }
    }
  }
}
