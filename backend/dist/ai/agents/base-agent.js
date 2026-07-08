"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BaseAIAgent = void 0;
class BaseAIAgent {
    engine;
    constructor(engine) {
        this.engine = engine;
    }
    async *generateStream(prompt, messages, options) {
        const systemPrompt = this.getSystemPrompt();
        for await (const chunk of this.engine.generateStream(systemPrompt, prompt, messages, options)) {
            yield chunk;
        }
    }
}
exports.BaseAIAgent = BaseAIAgent;
//# sourceMappingURL=base-agent.js.map