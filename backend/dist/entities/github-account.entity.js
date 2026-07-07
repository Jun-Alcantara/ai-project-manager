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
exports.GitHubAccount = void 0;
const typeorm_1 = require("typeorm");
const user_entity_1 = require("./user.entity");
const repository_entity_1 = require("./repository.entity");
let GitHubAccount = class GitHubAccount {
    id;
    userId;
    user;
    githubUserId;
    username;
    avatarUrl;
    accessTokenEncrypted;
    tokenType;
    scope;
    createdAt;
    repositories;
    repositoryCount;
};
exports.GitHubAccount = GitHubAccount;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)('uuid'),
    __metadata("design:type", String)
], GitHubAccount.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)(),
    __metadata("design:type", String)
], GitHubAccount.prototype, "userId", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => user_entity_1.User, (user) => user.githubAccounts, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'userId' }),
    __metadata("design:type", user_entity_1.User)
], GitHubAccount.prototype, "user", void 0);
__decorate([
    (0, typeorm_1.Column)(),
    __metadata("design:type", Number)
], GitHubAccount.prototype, "githubUserId", void 0);
__decorate([
    (0, typeorm_1.Column)(),
    __metadata("design:type", String)
], GitHubAccount.prototype, "username", void 0);
__decorate([
    (0, typeorm_1.Column)({ nullable: true }),
    __metadata("design:type", String)
], GitHubAccount.prototype, "avatarUrl", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text' }),
    __metadata("design:type", String)
], GitHubAccount.prototype, "accessTokenEncrypted", void 0);
__decorate([
    (0, typeorm_1.Column)({ nullable: true }),
    __metadata("design:type", String)
], GitHubAccount.prototype, "tokenType", void 0);
__decorate([
    (0, typeorm_1.Column)({ nullable: true }),
    __metadata("design:type", String)
], GitHubAccount.prototype, "scope", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)(),
    __metadata("design:type", Date)
], GitHubAccount.prototype, "createdAt", void 0);
__decorate([
    (0, typeorm_1.OneToMany)(() => repository_entity_1.Repository, (repo) => repo.githubAccount),
    __metadata("design:type", Array)
], GitHubAccount.prototype, "repositories", void 0);
exports.GitHubAccount = GitHubAccount = __decorate([
    (0, typeorm_1.Entity)('github_accounts')
], GitHubAccount);
//# sourceMappingURL=github-account.entity.js.map