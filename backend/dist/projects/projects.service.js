"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProjectsService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const project_entity_1 = require("../entities/project.entity");
const project_repository_entity_1 = require("../entities/project-repository.entity");
const repository_entity_1 = require("../entities/repository.entity");
let ProjectsService = class ProjectsService {
    projectRepo;
    projectRepoLinkRepo;
    repositoryRepo;
    constructor(projectRepo, projectRepoLinkRepo, repositoryRepo) {
        this.projectRepo = projectRepo;
        this.projectRepoLinkRepo = projectRepoLinkRepo;
        this.repositoryRepo = repositoryRepo;
    }
    async findAllByUser(userId) {
        return this.projectRepo.find({
            where: { userId },
            order: { createdAt: 'DESC' },
        });
    }
    async findOne(id, userId) {
        const project = await this.projectRepo.findOne({ where: { id, userId } });
        if (!project) {
            throw new common_1.NotFoundException('Project not found');
        }
        return project;
    }
    async create(dto, userId) {
        const project = this.projectRepo.create({
            userId,
            name: dto.name,
            description: dto.description ?? null,
            avatarUrl: dto.avatarUrl ?? null,
        });
        return this.projectRepo.save(project);
    }
    async update(id, dto, userId) {
        const project = await this.findOne(id, userId);
        Object.assign(project, dto);
        return this.projectRepo.save(project);
    }
    async remove(id, userId) {
        const project = await this.findOne(id, userId);
        await this.projectRepo.remove(project);
    }
    async getRepositories(projectId, userId) {
        await this.findOne(projectId, userId);
        return this.projectRepoLinkRepo.find({
            where: { projectId },
            relations: { repository: { githubAccount: true }, project: true },
            order: { role: 'ASC' },
        });
    }
    async setRepositories(projectId, dto, userId) {
        const project = await this.findOne(projectId, userId);
        const expectedRoles = dto.mode === 'single' ? ['single'] : ['frontend', 'backend'];
        const providedRoles = dto.repositories.map((item) => item.role).sort();
        const sortedExpected = [...expectedRoles].sort();
        if (providedRoles.length !== sortedExpected.length ||
            providedRoles.some((role, index) => role !== sortedExpected[index])) {
            throw new common_1.BadRequestException(dto.mode === 'single'
                ? 'A single-repository project requires exactly one "single" repository.'
                : 'A dual-repository project requires one "frontend" and one "backend" repository.');
        }
        const repositoryIds = dto.repositories.map((item) => item.repositoryId);
        const repositories = await this.repositoryRepo.find({
            where: { id: (0, typeorm_2.In)(repositoryIds) },
            relations: { githubAccount: true },
        });
        for (const item of dto.repositories) {
            const repo = repositories.find((r) => r.id === item.repositoryId);
            if (!repo || repo.githubAccount.userId !== userId) {
                throw new common_1.BadRequestException('One or more repositories are invalid or not accessible.');
            }
        }
        await this.projectRepoLinkRepo.delete({ projectId });
        const links = dto.repositories.map((item) => this.projectRepoLinkRepo.create({
            projectId,
            repositoryId: item.repositoryId,
            role: item.role,
        }));
        await this.projectRepoLinkRepo.save(links);
        project.repositoryMode = dto.mode;
        await this.projectRepo.save(project);
        return this.getRepositories(projectId, userId);
    }
    async clearRepositories(projectId, userId) {
        const project = await this.findOne(projectId, userId);
        await this.projectRepoLinkRepo.delete({ projectId });
        project.repositoryMode = null;
        await this.projectRepo.save(project);
    }
};
exports.ProjectsService = ProjectsService;
exports.ProjectsService = ProjectsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(project_entity_1.Project)),
    __param(1, (0, typeorm_1.InjectRepository)(project_repository_entity_1.ProjectRepository)),
    __param(2, (0, typeorm_1.InjectRepository)(repository_entity_1.Repository)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository])
], ProjectsService);
//# sourceMappingURL=projects.service.js.map