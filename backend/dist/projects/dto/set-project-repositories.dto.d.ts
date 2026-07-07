export declare class ProjectRepositoryItemDto {
    role: 'single' | 'frontend' | 'backend';
    repositoryId: string;
}
export declare class SetProjectRepositoriesDto {
    mode: 'single' | 'dual';
    repositories: ProjectRepositoryItemDto[];
}
