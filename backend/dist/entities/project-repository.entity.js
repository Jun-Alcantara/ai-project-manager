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
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProjectRepository = void 0;
const typeorm_1 = require("typeorm");
const project_entity_1 = require("./project.entity");
const repository_entity_1 = require("./repository.entity");
let ProjectRepository = class ProjectRepository {
    id;
    projectId;
    project;
    repositoryId;
    repository;
    role;
    createdAt;
};
exports.ProjectRepository = ProjectRepository;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], ProjectRepository.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)(),
    __metadata("design:type", String)
], ProjectRepository.prototype, "projectId", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => project_entity_1.Project, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'projectId' }),
    __metadata("design:type", project_entity_1.Project)
], ProjectRepository.prototype, "project", void 0);
__decorate([
    (0, typeorm_1.Column)(),
    __metadata("design:type", String)
], ProjectRepository.prototype, "repositoryId", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => repository_entity_1.Repository, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'repositoryId' }),
    __metadata("design:type", repository_entity_1.Repository)
], ProjectRepository.prototype, "repository", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar' }),
    __metadata("design:type", String)
], ProjectRepository.prototype, "role", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)(),
    __metadata("design:type", Date)
], ProjectRepository.prototype, "createdAt", void 0);
exports.ProjectRepository = ProjectRepository = __decorate([
    (0, typeorm_1.Entity)('project_repositories'),
    (0, typeorm_1.Unique)(['projectId', 'role'])
], ProjectRepository);
//# sourceMappingURL=project-repository.entity.js.map