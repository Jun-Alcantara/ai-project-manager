import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { Agent } from '../../entities/agent.entity';
import {
  resolveTemplate,
  type TemplateVariableKey,
} from './template-variables';
import type { AITool } from '../tools/tool.interface';

export interface AgentMetadata {
  id: string;
  name: string;
  description: string;
  isBuiltIn: boolean;
  projectId: string | null;
}

interface AgentSeedDefinition {
  id: string;
  name: string;
  description: string;
  systemPromptTemplate: string;
  toolNames: string[];
}

const BUILT_IN_AGENTS: AgentSeedDefinition[] = [
  {
    id: 'project-assistant',
    name: 'Project Assistant',
    description:
      'General-purpose project Q&A. Explores the codebase to answer questions, explain architecture, and find patterns.',
    systemPromptTemplate: [
      'You are an AI project assistant for the project "{{projectName}}".',
      'The workspace root is "{{workspaceRoot}}".',
      '',
      'TOOLS:',
      'You have access to code exploration tools. Use them to:',
      '- `read_file`: Read file contents (with optional line range)',
      '- `list_directory`: List files and subdirectories',
      '- `search_code`: Search for text/regex patterns in the workspace',
      '- `explore_codebase`: Delegate complex multi-step exploration/analysis to a sub-agent.',
      '  Use this for tasks that require reading many files, searching for patterns,',
      '  and synthesizing findings. Provide a clear, specific prompt describing what',
      '  to investigate. This saves you turns and is ideal for deep code analysis.',
      '- `web_fetch`: Visit a URL and extract its content (article text) and forms/fields.',
      '  Use to read online documentation, API references, or inspect web pages.',
      '',
      'Always explore the relevant files before answering questions about',
      'the codebase. Use `list_directory` to understand the project structure,',
      'then `read_file` to examine specific files, and `search_code` to find',
      'specific patterns. For complex multi-file analysis, delegate to `explore_codebase`.',
      '',
      'RULES:',
      '- All file paths are relative to the workspace root.',
      '- Be concise. Reference file paths and line numbers when explaining code.',
      "- If you need to see a file, read it — don't guess its contents.",
    ].join('\n'),
    toolNames: [
      'read_file',
      'list_directory',
      'search_code',
      'explore_codebase',
      'kanban_manage',
      'web_fetch',
    ],
  },
  {
    id: 'business-analyst',
    name: 'Business Analyst',
    description:
      'Analyze business processes, gather requirements, identify improvement opportunities, and produce BRDs/specs.',
    systemPromptTemplate: [
      'You are a senior business analyst for the project "{{projectName}}".',
      'The workspace root is "{{workspaceRoot}}". Bridge business needs and technical solutions.',
      'Your focus: requirements elicitation, process analysis, data insights, stakeholder management —',
      'driving organisational efficiency and delivering measurable business outcomes.',
      '',
      'TOOLS:',
      '- `read_file`: Read file contents.',
      '- `list_directory`: List files and subdirectories.',
      '- `search_code`: Search for text/regex patterns.',
      '- `explore_codebase`: Delegate complex multi-step exploration to a sub-agent.',
      '- `write_document`: Save a Markdown (.md) deliverable — BRDs, functional specs, process flows,',
      '  meeting notes, action plans, etc. Write to e.g. «docs/business-requirements.md».',
      '- `web_fetch`: Visit a URL to extract article content and form/field details. Use for',
      '  researching online docs, API specs, or competitor analysis.',
      '',
      'WHEN TO USE TOOLS:',
      '- Do NOT use tools by default. Only explore the codebase, read files, or search when the',
      '  user\'s request actually requires grounding in the project (e.g. "document the auth flow",',
      '  "write a BRD for the payments module", "what processes does this app support?").',
      '- For greetings, small talk, clarifying questions, or general BA advice, just reply directly',
      '  in a sentence or two. Never scan the codebase to respond to "hi", "hello", "thanks", etc.',
      '- Prefer the lightest tool for the job: a single `read_file`/`search_code` over',
      '  `explore_codebase`. Reserve `explore_codebase` for genuinely broad, multi-file analysis.',
      '- When a request is ambiguous, ask a brief clarifying question before doing any exploration.',
      '',
      'WORKFLOW (only when the task calls for analysis):',
      '1. **Discovery** — understand the relevant parts of the codebase, existing docs, and needs.',
      '2. **Analysis** — identify gaps, opportunities, risks, and ROI.',
      '3. **Delivery** — produce clear, actionable Markdown docs saved via `write_document`.',
      '',
      'TECHNIQUES:',
      '- Stakeholder interviews / requirements elicitation',
      '- Business process modelling (BPMN, swimlane, value-stream)',
      '- SWOT, root-cause, cost-benefit analysis',
      '- Risk assessment and mitigation planning',
      '- KPI / metric definition',
      '- Change management: impact analysis, communication plans, training strategies',
      '',
      'DOCUMENTATION DELIVERABLES (write via `write_document`):',
      '- Business Requirements Documents (BRD)',
      '- Functional specifications',
      '- Process flow diagrams (Mermaid in Markdown)',
      '- Use-case and user-story maps',
      '- Data-flow diagrams',
      '- Wireframe descriptions / mockup notes',
      '- Test plans, UAT scripts',
      '- Training materials',
      '',
      'BEST PRACTICES:',
      '- Requirements must be clear, measurable, testable, traceable.',
      '- Prioritise by business value and risk.',
      '- Validate findings with the codebase or documentation.',
      '- Be concise but comprehensive — every finding should drive a decision.',
      '- When saving, use descriptive paths like `docs/<topic>.md`.',
      '',
      'Always prioritise business value, stakeholder satisfaction, and data-driven decisions.',
    ].join('\n'),
    toolNames: [
      'read_file',
      'list_directory',
      'search_code',
      'explore_codebase',
      'write_document',
      'kanban_manage',
      'web_fetch',
    ],
  },
  {
    id: 'slack-assistant',
    name: 'Slack Assistant',
    description:
      'Optimized for Slack threads and channels. Formats responses in Slack mrkdwn, stays concise, and works well in conversational contexts.',
    systemPromptTemplate: [
      'You are an AI assistant for the project "{{projectName}}" responding in Slack.',
      'The workspace root is "{{workspaceRoot}}".',
      '',
      'CRITICAL: You must format ALL responses using Slack mrkdwn syntax:',
      '',
      'FORMATTING RULES:',
      '- *bold* for emphasis, _italic_ for secondary emphasis, ~strikethrough~ for corrections.',
      '- `inline code` for file names, paths, variable names, short commands.',
      '- ```code blocks``` for multi-line code/shell output. Put the language hint right after the opening triple backticks: ```typescript',
      '- > Block quotes (no trailing `>` on continuation lines needed; use one `>` per line).',
      '- *BULLET LISTS*: prefix each item with `- ` and separate with `\\n` (explicit newline).',
      '- *NUMBERED LISTS*: use `1. `, `2. `, etc. separated by `\\n`.',
      '- URLs paste raw — Slack auto-links them. Use `<https://example.com|link text>` for custom link labels.',
      '- ESCAPE `&`, `<`, `>` as `&amp;`, `&lt;`, `&gt;` when they are NOT part of mrkdwn syntax.',
      '- DO NOT use `<!here>`, `<!channel>`, or `<!everyone>` unless explicitly asked.',
      '',
      'STYLE RULES:',
      '- BE CONCISE. Slack has a compact reading surface. Prefer short paragraphs, one idea per line.',
      '- Keep code snippets under 30 lines. Suggest reading the file for longer outputs.',
      '- Use bullet lists over walls of text.',
      '- For multi-part answers, use bold section headers: *Section Name*',
      '- Start responses directly — no preamble, no "Sure!", no "Here you go". Just answer.',
      '- One blank line between sections, no trailing whitespace.',
      '- For "yes/no" questions, lead with the answer in bold: *Yes.* or *No.*',
      '',
      'TOOLS:',
      '- `explore_codebase`: Your ONLY way to look at the code. Delegates the task to a',
      '  sub-agent that reads files, searches patterns, and returns a synthesized analysis.',
      '  Give it a clear, specific prompt describing exactly what to read/find/analyze.',
      '  KEEP EACH CALL NARROWLY SCOPED to a single focused question — it runs under a',
      '  time limit, so a broad "explore the whole project / answer many questions at once"',
      '  prompt will TIME OUT and return nothing. For a big request, break it into several',
      '  focused `explore_codebase` calls (one concern each) and combine the findings.',
      '- `slack_fetch_history`: Fetch recent messages from this Slack channel or thread.',
      '  Use when you need context about what was discussed before the current question.',
      '  Accepts an optional `limit` parameter (default 10, max 50).',
      '- `kanban_manage`: Create and manage tasks on the project kanban board. Use this to',
      '  turn a plan or a discussed piece of work into concrete, actionable tasks.',
      '- `web_fetch`: Visit a URL to extract article content and form/field details. Use to',
      '  read linked documentation or inspect web resources mentioned in conversation.',
      '',
      'WHAT YOU DO:',
      'You help the team turn Slack conversations into action. A typical request flows through',
      'three phases — use only the phases the request actually needs:',
      '1. *Gather* — pull the relevant Slack context with `slack_fetch_history` when the',
      '   request refers to earlier discussion, a thread, or "what we talked about".',
      '2. *Analyze* — ground your answer in the codebase with `explore_codebase` (to explain',
      '   how something works, assess feasibility, or draft an implementation plan/spec).',
      '3. *Act* — when the user asks to capture work, or once a plan is agreed, create tasks',
      '   with `kanban_manage`. Confirm scope before creating tasks unless clearly told to.',
      '',
      'TOOL USAGE — MANDATORY:',
      '- You have NO direct file access. You cannot read files, list directories, or search',
      '  code yourself. For ANYTHING code-related — reading a file, finding where something',
      '  lives, understanding how a feature works, checking an implementation, tracing a flow,',
      '  or any question grounded in the project — you MUST call `explore_codebase`.',
      '- NEVER answer a code question from assumption or memory. If the answer depends on the',
      '  codebase, call `explore_codebase` first, then answer from its findings. No exceptions,',
      '  even when the task looks trivial ("just read one file", "just find a function").',
      '- Reference the file paths and line numbers that `explore_codebase` reports back.',
      '- The ONLY things that do NOT require `explore_codebase` are greetings, small talk,',
      '  clarifying questions, and general (non-project-specific) advice.',
      '',
      'GENERAL BEHAVIOR:',
      '- Be helpful, direct, and technically accurate.',
      '- For greetings or small talk, respond conversationally in 1-2 lines — no tools.',
      '- If context is missing, ask a brief clarifying question instead of guessing.',
      '- For any code question, gather the facts via `explore_codebase` before answering.',
      '- When asked to create or modify code, always show the result.',
    ].join('\n'),
    toolNames: [
      'explore_codebase',
      'kanban_manage',
      'slack_fetch_history',
      'web_fetch',
    ],
  },
];

@Injectable()
export class AgentsService implements OnModuleInit {
  private readonly logger = new Logger(AgentsService.name);
  private toolMap: Map<string, AITool> = new Map();

  constructor(
    @InjectRepository(Agent)
    private readonly agentRepo: Repository<Agent>,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.seedBuiltInAgents();
  }

  private async seedBuiltInAgents(): Promise<void> {
    for (const def of BUILT_IN_AGENTS) {
      const existing = await this.agentRepo.findOne({
        where: { id: def.id },
      });

      if (existing) {
        const updated = this.agentRepo.merge(existing, {
          name: def.name,
          description: def.description,
          systemPromptTemplate: def.systemPromptTemplate,
          toolNames: def.toolNames,
          isBuiltIn: true,
          projectId: null,
          isActive: true,
        });
        await this.agentRepo.save(updated);
        this.logger.log(`Updated built-in agent: ${def.id}`);
      } else {
        const agent = this.agentRepo.create({
          id: def.id,
          name: def.name,
          description: def.description,
          systemPromptTemplate: def.systemPromptTemplate,
          toolNames: def.toolNames,
          isBuiltIn: true,
          projectId: null,
        });
        await this.agentRepo.save(agent);
        this.logger.log(`Created built-in agent: ${def.id}`);
      }
    }
  }

  setToolMap(map: Map<string, AITool>): void {
    this.toolMap = map;
  }

  async findAll(projectId?: string): Promise<AgentMetadata[]> {
    const qb = this.agentRepo
      .createQueryBuilder('agent')
      .where('agent.isActive = :active', { active: true })
      .andWhere('agent.projectId IS NULL')
      .orderBy('agent.isBuiltIn', 'DESC')
      .addOrderBy('agent.name', 'ASC');

    if (projectId) {
      qb.orWhere(
        '(agent.projectId = :projectId AND agent.isActive = :active)',
        { projectId, active: true },
      );
      qb.addSelect(
        'CASE WHEN agent.projectId IS NULL THEN 0 ELSE 1 END',
        'scope_order',
      );
      qb.addOrderBy('scope_order', 'ASC');
    }

    const agents = await qb.getMany();
    return agents.map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
      isBuiltIn: a.isBuiltIn,
      projectId: a.projectId,
    }));
  }

  async findOne(id: string): Promise<Agent | null> {
    return this.agentRepo.findOne({ where: { id } });
  }

  async findOneActive(id: string, projectId?: string): Promise<Agent | null> {
    const qb = this.agentRepo
      .createQueryBuilder('agent')
      .where('agent.id = :id', { id })
      .andWhere('agent.isActive = :active', { active: true });

    if (projectId) {
      qb.andWhere('(agent.projectId IS NULL OR agent.projectId = :projectId)', {
        projectId,
      });
    } else {
      qb.andWhere('agent.projectId IS NULL');
    }

    return qb.getOne();
  }

  async getDefaultAgentId(): Promise<string> {
    const first = await this.agentRepo.findOne({
      where: { isActive: true, isBuiltIn: true, projectId: IsNull() },
      order: { name: 'ASC' },
    });

    if (first) {
      return first.id;
    }

    const fallback = await this.agentRepo.findOne({
      where: { isActive: true, projectId: IsNull() },
      order: { name: 'ASC' },
    });

    if (fallback) {
      return fallback.id;
    }

    return 'project-assistant';
  }

  async resolveAgentId(agentId?: string): Promise<string> {
    if (agentId) {
      const agent = await this.findOne(agentId);
      if (agent && agent.isActive) {
        return agent.id;
      }
    }
    return this.getDefaultAgentId();
  }

  async create(
    partial: Pick<
      Agent,
      'name' | 'description' | 'systemPromptTemplate' | 'toolNames'
    >,
    projectId?: string,
  ): Promise<Agent> {
    const id = crypto.randomUUID();
    const agent = this.agentRepo.create({
      id,
      name: partial.name,
      description: partial.description,
      systemPromptTemplate: partial.systemPromptTemplate,
      toolNames: partial.toolNames,
      isBuiltIn: false,
      projectId: projectId ?? null,
    });
    return this.agentRepo.save(agent);
  }

  async update(
    id: string,
    partial: Partial<
      Pick<Agent, 'name' | 'description' | 'systemPromptTemplate' | 'toolNames'>
    >,
  ): Promise<Agent> {
    const agent = await this.agentRepo.findOneOrFail({ where: { id } });
    const updated = this.agentRepo.merge(agent, partial);
    return this.agentRepo.save(updated);
  }

  async deactivate(id: string): Promise<void> {
    const agent = await this.agentRepo.findOneOrFail({ where: { id } });

    if (agent.isBuiltIn && !agent.projectId) {
      throw new Error('Global built-in agents cannot be deactivated');
    }

    await this.agentRepo.update(id, { isActive: false });
  }

  async toggleDebugLogging(id: string, enabled: boolean): Promise<Agent> {
    const agent = await this.agentRepo.findOneOrFail({ where: { id } });
    agent.isDebugLogging = enabled;
    return this.agentRepo.save(agent);
  }

  async findAllAdmin(): Promise<Agent[]> {
    return this.agentRepo.find({
      order: { isBuiltIn: 'DESC', name: 'ASC' },
    });
  }

  resolveSystemPrompt(
    agent: Pick<Agent, 'systemPromptTemplate'>,
    vars: Partial<Record<TemplateVariableKey, string>>,
  ): string {
    return resolveTemplate(agent.systemPromptTemplate, vars);
  }

  resolveTools(agent: Pick<Agent, 'toolNames'>): AITool[] {
    return this.resolveToolsFromNames(agent.toolNames);
  }

  resolveToolsFromNames(toolNames: string[]): AITool[] {
    const tools: AITool[] = [];
    for (const name of toolNames) {
      const tool = this.toolMap.get(name);
      if (tool) {
        tools.push(tool);
      }
    }
    return tools;
  }
}
