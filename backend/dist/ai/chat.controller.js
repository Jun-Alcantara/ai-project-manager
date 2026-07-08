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
exports.ChatController = void 0;
const common_1 = require("@nestjs/common");
const jwt_1 = require("@nestjs/jwt");
const jwt_auth_guard_1 = require("../auth/jwt-auth.guard");
const ai_service_1 = require("./ai.service");
const chat_dto_1 = require("./dto/chat.dto");
let ChatController = class ChatController {
    aiService;
    jwtService;
    constructor(aiService, jwtService) {
        this.aiService = aiService;
        this.jwtService = jwtService;
    }
    async createSession(projectId, dto) {
        return this.aiService.createSession(projectId, dto.title);
    }
    async listSessions(projectId) {
        return this.aiService.getSessions(projectId);
    }
    async getSession(projectId, sessionId) {
        const session = await this.aiService.getSession(sessionId, projectId);
        const messages = await this.aiService.getMessages(sessionId);
        return { ...session, messages };
    }
    async streamChat(projectId, sessionId, message, token, req, res) {
        if (!token) {
            throw new common_1.UnauthorizedException('Token query parameter is required');
        }
        try {
            this.jwtService.verify(token);
        }
        catch {
            throw new common_1.UnauthorizedException('Invalid or expired token');
        }
        if (!sessionId || !message) {
            res.status(400).json({ error: 'sessionId and message are required' });
            return;
        }
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();
        const keepalive = setInterval(() => {
            res.write(': keepalive\n\n');
        }, 15000);
        try {
            for await (const chunk of this.aiService.streamChat(sessionId, projectId, message)) {
                const lines = chunk.split('\n');
                for (const line of lines) {
                    if (line.trim()) {
                        res.write(`data: ${JSON.stringify({ content: line })}\n\n`);
                    }
                }
            }
            res.write(`event: done\ndata: {}\n\n`);
        }
        catch (err) {
            res.write(`event: error\ndata: ${JSON.stringify({ message: err instanceof Error ? err.message : 'Stream failed' })}\n\n`);
        }
        finally {
            clearInterval(keepalive);
            res.end();
        }
    }
    saveFile(projectId, dto) {
        return this.aiService.saveFile(projectId, dto.path, dto.content);
    }
};
exports.ChatController = ChatController;
__decorate([
    (0, common_1.Post)('chat/sessions'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    __param(0, (0, common_1.Param)('projectId')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, chat_dto_1.CreateSessionDto]),
    __metadata("design:returntype", Promise)
], ChatController.prototype, "createSession", null);
__decorate([
    (0, common_1.Get)('chat/sessions'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    __param(0, (0, common_1.Param)('projectId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], ChatController.prototype, "listSessions", null);
__decorate([
    (0, common_1.Get)('chat/sessions/:sessionId'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    __param(0, (0, common_1.Param)('projectId')),
    __param(1, (0, common_1.Param)('sessionId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String]),
    __metadata("design:returntype", Promise)
], ChatController.prototype, "getSession", null);
__decorate([
    (0, common_1.Get)('chat/stream'),
    __param(0, (0, common_1.Param)('projectId')),
    __param(1, (0, common_1.Query)('sessionId')),
    __param(2, (0, common_1.Query)('message')),
    __param(3, (0, common_1.Query)('token')),
    __param(4, (0, common_1.Req)()),
    __param(5, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String, String, Object, Object]),
    __metadata("design:returntype", Promise)
], ChatController.prototype, "streamChat", null);
__decorate([
    (0, common_1.Post)('files'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.HttpCode)(common_1.HttpStatus.OK),
    __param(0, (0, common_1.Param)('projectId')),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, chat_dto_1.SaveFileDto]),
    __metadata("design:returntype", void 0)
], ChatController.prototype, "saveFile", null);
exports.ChatController = ChatController = __decorate([
    (0, common_1.Controller)('api/projects/:projectId'),
    __metadata("design:paramtypes", [ai_service_1.AiService,
        jwt_1.JwtService])
], ChatController);
//# sourceMappingURL=chat.controller.js.map