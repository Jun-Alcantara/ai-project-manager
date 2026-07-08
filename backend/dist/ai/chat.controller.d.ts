import type { Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { AiService } from './ai.service';
import { CreateSessionDto, SaveFileDto } from './dto/chat.dto';
export declare class ChatController {
    private readonly aiService;
    private readonly jwtService;
    constructor(aiService: AiService, jwtService: JwtService);
    createSession(projectId: string, dto: CreateSessionDto): Promise<import("../entities").ChatSession>;
    listSessions(projectId: string): Promise<import("../entities").ChatSession[]>;
    getSession(projectId: string, sessionId: string): Promise<{
        messages: import("../entities").ChatMessage[];
        id?: string | undefined;
        projectId?: string | undefined;
        project?: import("../entities").Project | undefined;
        opencodeSessionId?: string | null | undefined;
        title?: string | undefined;
        createdAt?: Date | undefined;
        updatedAt?: Date | undefined;
    }>;
    streamChat(projectId: string, sessionId: string, message: string, token: string, req: Request, res: Response): Promise<void>;
    saveFile(projectId: string, dto: SaveFileDto): {
        path: string;
    };
}
