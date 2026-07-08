import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { ChatSession } from '../entities/chat-session.entity';
import { ChatMessage } from '../entities/chat-message.entity';
import { Project } from '../entities/project.entity';
import { OpenCodeEngine } from './engine/opencode.engine';
import { ProjectChatAgent } from './agents/project-chat.agent';
import type { AIEngine } from './engine/ai-engine.interface';
import * as path from 'path';
import * as fs from 'fs';

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly engines = new Map<string, AIEngine>();
  private readonly agents = new Map<string, ProjectChatAgent>();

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
    const base = this.configService.get<string>(
      'WORKSPACE_ROOT',
      '../projects',
    );
    return path.resolve(process.cwd(), base, projectId);
  }

  private getApiKey(): string {
    return this.configService.get<string>('DEEPSEEK_API_KEY', '');
  }

  private getOrCreateEngine(projectId: string): AIEngine {
    const existing = this.engines.get(projectId);
    if (existing) return existing;

    const workspaceRoot = this.resolveWorkspaceRoot(projectId);
    const apiKey = this.getApiKey();

    const engine = new OpenCodeEngine({
      workspaceRoot,
      projectId,
      deepseekApiKey: apiKey,
    });

    this.engines.set(projectId, engine);
    return engine;
  }

  private getOrCreateAgent(
    projectId: string,
    projectName: string,
  ): ProjectChatAgent {
    const existing = this.agents.get(projectId);
    if (existing) return existing;

    const engine = this.getOrCreateEngine(projectId);
    const workspaceRoot = this.resolveWorkspaceRoot(projectId);

    const agent = new ProjectChatAgent(engine, workspaceRoot, projectName);
    this.agents.set(projectId, agent);
    return agent;
  }

  async createSession(projectId: string, title: string): Promise<ChatSession> {
    const session = this.sessionRepo.create({
      projectId,
      title: title.slice(0, 200),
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
  ): Promise<ChatMessage> {
    const message = this.messageRepo.create({ sessionId, role, content });
    return this.messageRepo.save(message);
  }

  async *streamChat(
    sessionId: string,
    projectId: string,
    userMessage: string,
  ): AsyncIterable<string> {
    const project = await this.projectRepo.findOne({
      where: { id: projectId },
    });

    if (!project) {
      throw new Error('Project not found');
    }

    const agent = this.getOrCreateAgent(projectId, project.name);

    await this.saveMessage(sessionId, 'user', userMessage);

    const allMessages = await this.getMessages(sessionId);
    const priorMessages = allMessages.slice(0, -1);

    const history = priorMessages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    let fullResponse = '';

    try {
      for await (const chunk of agent.generateStream(userMessage, history, {
        temperature: 0.7,
      })) {
        fullResponse += chunk;
        yield chunk;
      }
    } finally {
      if (fullResponse) {
        await this.saveMessage(sessionId, 'assistant', fullResponse);
      }

      await this.sessionRepo.update(sessionId, { updatedAt: new Date() });
    }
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
    const engine = this.engines.get(projectId);
    if (engine) {
      await engine.shutdown();
      this.engines.delete(projectId);
    }
    this.agents.delete(projectId);
  }
}
