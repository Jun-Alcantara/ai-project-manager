"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenCodeEngine = void 0;
const common_1 = require("@nestjs/common");
const child_process_1 = require("child_process");
class OpenCodeEngine {
    logger = new common_1.Logger(OpenCodeEngine.name);
    workspaceRoot;
    projectId;
    deepseekApiKey;
    constructor(config) {
        this.workspaceRoot = config.workspaceRoot;
        this.projectId = config.projectId;
        this.deepseekApiKey = config.deepseekApiKey;
    }
    async generate(systemPrompt, prompt, messages, options) {
        const chunks = [];
        for await (const chunk of this.generateStream(systemPrompt, prompt, messages, options)) {
            chunks.push(chunk);
        }
        return chunks.join('');
    }
    async *generateStream(systemPrompt, prompt, messages, options) {
        const model = 'deepseek/deepseek-v4-pro';
        const previousMessages = messages
            .map((m) => `<${m.role === 'user' ? 'user' : 'assistant'}_message>${m.content}</${m.role === 'user' ? 'user' : 'assistant'}_message>`)
            .join('\n');
        const fullPrompt = [
            `<system_prompt>${systemPrompt}</system_prompt>`,
            previousMessages
                ? `<conversation_history>${previousMessages}</conversation_history>`
                : '',
            `<user_query>${prompt}</user_query>`,
        ]
            .filter(Boolean)
            .join('\n');
        const startTime = Date.now();
        this.logger.log(`[${this.projectId}] Spawning: opencode run --dir ${this.workspaceRoot} --model ${model}`);
        this.logger.log(`[${this.projectId}] Prompt: ${prompt.slice(0, 120)}${prompt.length > 120 ? '...' : ''}`);
        const child = (0, child_process_1.spawn)('opencode', ['run', '--dir', this.workspaceRoot, '--model', model, fullPrompt], {
            env: {
                ...process.env,
                DEEPSEEK_API_KEY: this.deepseekApiKey,
            },
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        this.logger.log(`[${this.projectId}] opencode PID: ${child.pid}`);
        const decoder = new TextDecoder();
        let buffer = '';
        let lineCount = 0;
        let outputCharCount = 0;
        const stderrParts = [];
        child.stderr?.on('data', (chunk) => {
            stderrParts.push(chunk);
            const text = decoder.decode(chunk, { stream: true });
            if (text.trim()) {
                this.logger.debug(`[${this.projectId}] stderr: ${text.trim()}`);
            }
        });
        child.on('close', (code) => {
            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            this.logger.log(`[${this.projectId}] opencode exited with code ${code} after ${elapsed}s (${lineCount} lines / ${outputCharCount} chars output)`);
        });
        for await (const chunk of child.stdout) {
            buffer += decoder.decode(chunk, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
                const trimmed = line.trim();
                if (trimmed) {
                    lineCount++;
                    outputCharCount += trimmed.length;
                    yield trimmed + '\n';
                }
            }
        }
        if (buffer.trim()) {
            lineCount++;
            outputCharCount += buffer.trim().length;
            yield buffer.trim();
        }
        const stderr = decoder.decode(Buffer.concat(stderrParts));
        const exitCode = await new Promise((resolve) => {
            if (child.exitCode !== null) {
                resolve(child.exitCode);
            }
            else {
                child.on('close', resolve);
            }
        });
        if (exitCode !== 0) {
            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            this.logger.error(`[${this.projectId}] opencode failed (exit ${exitCode}, ${elapsed}s): ${stderr || 'no stderr'}`);
            throw new Error(stderr || `opencode failed with exit code ${exitCode} after ${elapsed}s`);
        }
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        this.logger.log(`[${this.projectId}] Done in ${elapsed}s — ${lineCount} lines, ${outputCharCount} chars`);
    }
    shutdown() {
        this.logger.log(`Shutting down opencode engine for project ${this.projectId}`);
        return Promise.resolve();
    }
}
exports.OpenCodeEngine = OpenCodeEngine;
//# sourceMappingURL=opencode.engine.js.map