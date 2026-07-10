import type { AIEngine } from '../engine/ai-engine.interface';
import { BaseAIAgent } from './base-agent';
import type { AITool } from '../tools/tool.interface';

export class ConfigurableAgent extends BaseAIAgent {
  protected readonly name: string;
  protected readonly description: string;
  public readonly tools: AITool[];
  private readonly systemPrompt: string;

  constructor(
    engine: AIEngine,
    config: {
      name: string;
      description: string;
      systemPrompt: string;
      tools: AITool[];
    },
  ) {
    super(engine);
    this.name = config.name;
    this.description = config.description;
    this.systemPrompt = config.systemPrompt;
    this.tools = config.tools;
  }

  getSystemPrompt(): string {
    return this.systemPrompt;
  }
}
