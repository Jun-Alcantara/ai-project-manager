"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var AiService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AiService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const config_1 = require("@nestjs/config");
const chat_session_entity_1 = require("../entities/chat-session.entity");
const chat_message_entity_1 = require("../entities/chat-message.entity");
const project_entity_1 = require("../entities/project.entity");
const opencode_engine_1 = require("./engine/opencode.engine");
const project_chat_agent_1 = require("./agents/project-chat.agent");
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
let AiService = AiService_1 = class AiService {
    sessionRepo;
    messageRepo;
    projectRepo;
    configService;
    logger = new common_1.Logger(AiService_1.name);
    engines = new Map();
    agents = new Map();
    constructor(sessionRepo, messageRepo, projectRepo, configService) {
        this.sessionRepo = sessionRepo;
        this.messageRepo = messageRepo;
        this.projectRepo = projectRepo;
        this.configService = configService;
    }
    resolveWorkspaceRoot(projectId) {
        const base = this.configService.get('WORKSPACE_ROOT', '../projects');
        return path.resolve(process.cwd(), base, projectId);
    }
    getApiKey() {
        return this.configService.get('DEEPSEEK_API_KEY', '');
    }
    getOrCreateEngine(projectId) {
        const existing = this.engines.get(projectId);
        if (existing)
            return existing;
        const workspaceRoot = this.resolveWorkspaceRoot(projectId);
        const apiKey = this.getApiKey();
        const engine = new opencode_engine_1.OpenCodeEngine({
            workspaceRoot,
            projectId,
            deepseekApiKey: apiKey,
        });
        this.engines.set(projectId, engine);
        return engine;
    }
    getOrCreateAgent(projectId, projectName) {
        const existing = this.agents.get(projectId);
        if (existing)
            return existing;
        const engine = this.getOrCreateEngine(projectId);
        const workspaceRoot = this.resolveWorkspaceRoot(projectId);
        const agent = new project_chat_agent_1.ProjectChatAgent(engine, workspaceRoot, projectName);
        this.agents.set(projectId, agent);
        return agent;
    }
    async createSession(projectId, title) {
        const session = this.sessionRepo.create({
            projectId,
            title: title.slice(0, 200),
        });
        return this.sessionRepo.save(session);
    }
    async getSessions(projectId) {
        return this.sessionRepo.find({
            where: { projectId },
            order: { updatedAt: 'DESC' },
        });
    }
    async getSession(sessionId, projectId) {
        return this.sessionRepo.findOne({
            where: { id: sessionId, projectId },
        });
    }
    async getMessages(sessionId) {
        return this.messageRepo.find({
            where: { sessionId },
            order: { createdAt: 'ASC' },
        });
    }
    async saveMessage(sessionId, role, content) {
        const message = this.messageRepo.create({ sessionId, role, content });
        return this.messageRepo.save(message);
    }
    async *streamChat(sessionId, projectId, userMessage) {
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
        }
        finally {
            if (fullResponse) {
                await this.saveMessage(sessionId, 'assistant', fullResponse);
            }
            await this.sessionRepo.update(sessionId, { updatedAt: new Date() });
        }
    }
    saveFile(projectId, filePath, content) {
        if (!filePath.endsWith('.md')) {
            throw new Error('Only .md files can be saved');
        }
        if (filePath.includes('..')) {
            throw new Error('Path traversal not allowed');
        }
        const cleanPath = filePath.replace(/^[/\\]+/, '');
        const lowerPath = cleanPath.toLowerCase();
        if (lowerPath.startsWith('frontend/') ||
            lowerPath.startsWith('backend/') ||
            lowerPath === 'frontend' ||
            lowerPath === 'backend') {
            throw new Error('Cannot save files inside frontend/ or backend/ directories');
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
    async shutdownProject(projectId) {
        const engine = this.engines.get(projectId);
        if (engine) {
            await engine.shutdown();
            this.engines.delete(projectId);
        }
        this.agents.delete(projectId);
    }
};
exports.AiService = AiService;
exports.AiService = AiService = AiService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(chat_session_entity_1.ChatSession)),
    __param(1, (0, typeorm_1.InjectRepository)(chat_message_entity_1.ChatMessage)),
    __param(2, (0, typeorm_1.InjectRepository)(project_entity_1.Project)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        config_1.ConfigService])
], AiService);
//# sourceMappingURL=ai.service.js.map