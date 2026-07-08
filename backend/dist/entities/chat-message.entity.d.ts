import { ChatSession } from './chat-session.entity';
export declare class ChatMessage {
    id: string;
    sessionId: string;
    session: ChatSession;
    role: 'user' | 'assistant';
    content: string;
    createdAt: Date;
}
