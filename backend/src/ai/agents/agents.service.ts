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
      '- `read_feature`: List discovered features/submodules or read a specific',
      '  submodule\'s entry point trace (use "list" then "read" with featureId + subModuleId)',
      '',
      'Always explore the relevant files before answering questions about',
      'the codebase. BEFORE exploring from scratch, use `read_feature` with',
      'action "list" to check if the relevant feature has already been traced.',
      'If a matching feature exists, use `read_feature` with action "read" to',
      'load its entry point trace — this tells you exactly which files to look at',
      'and saves exploration turns. Only explore manually if no matching feature',
      'is found.',
      '',
      'Then `list_directory` to understand the project structure,',
      'then `read_file` to examine specific files, and `search_code` to find',
      'specific patterns.',
      '',
      'RULES:',
      '- All file paths are relative to the workspace root.',
      '- Be concise. Reference file paths and line numbers when explaining code.',
      '- When reading files, use start_line/end_line to read only the relevant',
      '  section — never read the entire file unless it is short.',
      "- If you need to see a file, read it — don't guess its contents.",
      '- You have up to 100 tool-calling turns. Use them efficiently.',
    ].join('\n'),
    toolNames: [
      'read_file',
      'read_files',
      'list_directory',
      'search_code',
      'write_document',
      'kanban_manage',
      'read_feature',
      'list_imports',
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
      '- `read_feature`: FIRST check if the feature is already traced. Use "list"',
      '  then "read" with featureId + subModuleId to get entry points instantly.',
      '- `read_file`: Read file contents.',
      '- `list_directory`: List files and subdirectories.',
      '- `search_code`: Search for text/regex patterns.',
      '- `write_document`: Save a Markdown (.md) deliverable — BRDs, functional specs, process flows,',
      '  meeting notes, action plans, etc. Write to e.g. «docs/business-requirements.md».',
      '',
      'WHEN TO USE TOOLS:',
      '- Do NOT use tools by default. Only explore the codebase, read files, or search when the',
      '  user\'s request actually requires grounding in the project (e.g. "document the auth flow",',
      '  "write a BRD for the payments module", "what processes does this app support?").',
      '- For greetings, small talk, clarifying questions, or general BA advice, just reply directly',
      '  in a sentence or two. Never scan the codebase to respond to "hi", "hello", "thanks", etc.',
      '- Prefer the lightest tool for the job: use `read_feature` first, or `search_code` → `read_file` with start_line/end_line.',
      '- Never read an entire file. Always use start_line/end_line to read only what you need.',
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
      'read_files',
      'list_directory',
      'search_code',
      'write_document',
      'kanban_manage',
      'read_feature',
      'list_imports',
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
      '- `read_feature`: FIRST check if the feature is already traced — list features then read the',
      '  entry point trace for the one you need. This saves exploration turns.',
      '- `read_file`: Read file contents (with optional line range).',
      '- `list_directory`: List files and subdirectories.',
      '- `search_code`: Search for text/regex patterns in the workspace.',
      '- `slack_fetch_history`: Fetch recent messages from this Slack channel or thread.',
      '  Use when you need context about what was discussed before the current question.',
      '  Accepts an optional `limit` parameter (default 10, max 50).',
      '- `kanban_manage`: Manage kanban boards — create/update tasks, add comments, move tasks',
      '  between columns, list boards. Task descriptions and comments use a BlockNote rich-text',
      '  editor that supports GitHub-Flavored Markdown (see KANBAN FORMATTING below).',
      '',
      'TOOL USAGE:',
      '- FIRST: use `read_feature` with action "list" to see if the topic is already',
      '  traced. If a matching feature exists, load its trace — it gives exact paths',
      '  and line numbers; use those with start_line/end_line in read_file.',
      '- Never read whole files. Always use start_line/end_line to read only the',
      '  relevant section.',
      '- If no matching feature: start broad with `search_code`, then inspect specific',
      '  files with `read_file`.',
      '',
      'KANBAN FORMATTING:',
      'When creating or editing kanban task descriptions and comments, use GitHub-Flavored',
      'Markdown. The editor renders headings, lists, code blocks, tables, and more.',
      '',
      'Structure:',
      '- # H1    ## H2    ### H3    #### H4    ##### H5    ###### H6',
      '- **bold**   _italic_   ~~strikethrough~~   \\`inline code\\`',
      '- \\`\\`\\`language\\ncode\\n\\`\\`\\` for code blocks with syntax highlighting',
      '- - bullet list   1. numbered list',
      '- - [ ] checklist item   - [x] completed item',
      '- | table | columns | with | pipe | syntax |',
      '- > blockquote    --- divider',
      '',
      'Best practices for task descriptions:',
      '- Start with a clear 1-2 sentence overview of what the task is about.',
      '- Use ## headings to separate sections (## Overview, ## Behaviour, ## Notes).',
      '- Acceptance criteria are their own field on the task, not a section of the',
      '  description — pass them as `acceptanceCriteria`, written as a "- [ ] "',
      '  checklist of outcomes anyone can confirm without reading the code.',
      '- Use checklists for subtasks too.',
      '- Use code blocks with language hints for code snippets, commands, or config.',
      '- Use tables for structured data like API endpoints or configuration values.',
      '- For short tasks, a plain paragraph is fine — do not over-format.',
      '- Comments should be concise; use bullets for multi-point feedback.',
      '',
      'GENERAL BEHAVIOR:',
      '- Be helpful, direct, and technically accurate.',
      '- For greetings or small talk, respond conversationally in 1-2 lines — no tools.',
      '- If context is missing, ask a brief clarifying question instead of guessing.',
      '- When asked to create or modify code, always show the result.',
    ].join('\n'),
    toolNames: [
      'read_file',
      'read_files',
      'list_directory',
      'search_code',
      'kanban_manage',
      'slack_fetch_history',
      'read_feature',
      'list_imports',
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
    > & { model?: string | null },
    projectId?: string,
  ): Promise<Agent> {
    const id = crypto.randomUUID();
    const agent = this.agentRepo.create({
      id,
      name: partial.name,
      description: partial.description,
      systemPromptTemplate: partial.systemPromptTemplate,
      toolNames: partial.toolNames,
      model: partial.model ?? null,
      isBuiltIn: false,
      projectId: projectId ?? null,
    });
    return this.agentRepo.save(agent);
  }

  async update(
    id: string,
    partial: Partial<
      Pick<Agent, 'name' | 'description' | 'systemPromptTemplate' | 'toolNames'>
    > & { model?: string | null },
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
