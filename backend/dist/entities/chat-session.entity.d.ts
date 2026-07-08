import { Project } from './project.entity';
export declare class ChatSession {
    id: string;
    projectId: string;
    project: Project;
    opencodeSessionId: string | null;
    title: string;
    createdAt: Date;
    updatedAt: Date;
}
