import { User } from './user.entity';
export declare class Project {
    id: string;
    userId: string;
    user: User;
    name: string;
    description: string | null;
    avatarUrl: string | null;
    repositoryMode: 'single' | 'dual' | null;
    createdAt: Date;
    updatedAt: Date;
}
