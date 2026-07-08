import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { ChatSession } from '../entities/chat-session.entity';
import { ChatMessage } from '../entities/chat-message.entity';
import { Project } from '../entities/project.entity';
export declare class AiService {
    private readonly sessionRepo;
    private readonly messageRepo;
    private readonly projectRepo;
    private readonly configService;
    private readonly logger;
    private readonly engines;
    private readonly agents;
    constructor(sessionRepo: Repository<ChatSession>, messageRepo: Repository<ChatMessage>, projectRepo: Repository<Project>, configService: ConfigService);
    private resolveWorkspaceRoot;
    private getApiKey;
    private getOrCreateEngine;
    private getOrCreateAgent;
    createSession(projectId: string, title: string): Promise<ChatSession>;
    getSessions(projectId: string): Promise<ChatSession[]>;
    getSession(sessionId: string, projectId: string): Promise<ChatSession | null>;
    getMessages(sessionId: string): Promise<ChatMessage[]>;
    saveMessage(sessionId: string, role: 'user' | 'assistant', content: string): Promise<ChatMessage>;
    streamChat(sessionId: string, projectId: string, userMessage: string): AsyncIterable<string>;
    saveFile(projectId: string, filePath: string, content: string): {
        path: string;
    };
    shutdownProject(projectId: string): Promise<void>;
}
