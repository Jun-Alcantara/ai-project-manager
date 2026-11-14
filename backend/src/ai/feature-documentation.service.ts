import { Injectable, Logger } from '@nestjs/common';
import { AiService, slugify, type ProjectFeature } from './ai.service';
import * as path from 'path';
import * as fs from 'fs';

const CONTEXT_DIR = '.aiprojectmanager';
const PROGRESS_FILE = 'features-progress.json';
const FEATURES_DOC_SUBDIR = 'features';
const MAX_MEMORY_CHARS = 4000;
const MAX_RETRIES_PER_ITEM = 3;

interface PlanItem {
  featureId: string;
  featureName: string;
  subModuleId: string;
  subModuleName: string;
}

interface ItemProgress {
  status: 'pending' | 'running' | 'done' | 'failed';
  docPath: string;
  attempts: number;
  error?: string;
  updatedAt: string;
}

interface RollupProgress {
  status: 'pending' | 'running' | 'done' | 'failed';
  path: string;
  attempts: number;
  updatedAt: string;
}

export interface FeaturesProgress {
  status: 'idle' | 'planning' | 'running' | 'done' | 'cancelled';
  runStartedAt: string;
  orderedPlan: PlanItem[];
  projectMemory: string;
  items: Record<string, ItemProgress>;
  featureRollups: Record<string, RollupProgress>;
  featuresHash: string;
}

const PLANNING_PROMPT = [
  'You are given a list of features and their sub-modules discovered in a',
  'software project. Your task is to decide the ORDER in which they should be',
  'documented, so that foundational or prerequisite sub-modules come before',
  'those that depend on them.',
  '',
  'Infer dependencies from the feature and sub-module NAMES only — use common',
  'sense patterns (e.g. "Authentication" before "Dashboard", "User Profile"',
  'before "Settings", "API" before "Frontend").',
  '',
  'Output ONLY a single JSON object:',
  '{',
  '  "plan": [',
  '    { "featureId": "<id>", "subModuleId": "<id>" },',
  '    ...',
  '  ],',
  '  "rationale": "Brief explanation of ordering decisions."',
  '}',
  '',
  'Rules:',
  '- Include EVERY (featureId, subModuleId) pair exactly once.',
  '- Reorder pairs so that independent ones come before dependent ones.',
  '- Keep the JSON valid. No prose, no code fence.',
].join('\n');

function buildDocumentationPrompt(
  featureName: string,
  subModuleName: string,
  fileHints: string[],
  projectMemory: string,
): string {
  const memoryBlock = projectMemory.trim()
    ? `\n## Project Memory (from earlier sub-modules)\n${projectMemory}\n`
    : '';
  const hintsBlock =
    fileHints.length > 0
      ? `\n## Seed Files (start here)\n${fileHints.map((h) => `- \`${h}\``).join('\n')}\n`
      : '';
  return [
    `Your task is to DOCUMENT the sub-module "${subModuleName}", which is part of`,
    `the "${featureName}" feature.`,
    hintsBlock,
    memoryBlock,
    '## How to work',
    '1. Read the seed files above first (use RELATIVE paths with read_file).',
    '2. Optionally read 2-3 more directly-related files if needed.',
    '3. Then produce the documentation as your FINAL RESPONSE.',
    '',
    '## Audience & Tone',
    'Write for a NON-TECHNICAL business stakeholder (e.g. a product manager or',
    'business owner). Your goal is to explain the BUSINESS LOGIC — what the system',
    'does, the rules it enforces, and what the user experiences.',
    '- In the business sections, avoid jargon, file names, function names,',
    '  framework names, and code. If a technical concept is essential, explain it',
    '  in one plain sentence.',
    '- Prefer concrete, real-world examples over abstractions.',
    '- You still READ the code/seed files to learn the logic — you just describe it',
    '  in plain language. Technical detail belongs ONLY in the Technical Reference.',
    '',
    '## Output',
    'Produce a CONCISE Markdown document as your response text. Do NOT call any',
    'tool to save it — the system saves your response automatically. Use EXACTLY',
    'these sections, in this order:',
    '',
    `# ${subModuleName}`,
    '',
    '## What It Does',
    "A plain-language description of this capability from the user's point of view.",
    '',
    '## Who Uses It',
    'The people or roles involved (e.g. "customers", "administrators").',
    '',
    '## How It Works — Step by Step',
    'A numbered walk-through of what happens, in everyday language.',
    '',
    '## Business Rules',
    'The core logic in plain terms — the conditions, requirements, and decisions',
    'the system enforces, with concrete examples. (e.g. "A user must verify their',
    'email before they can log in", "Only orders over $50 qualify for free',
    'shipping".)',
    '',
    '## What Can Go Wrong',
    'Error or edge situations explained plainly (e.g. "If the email is already',
    'registered, the person is asked to log in instead").',
    '',
    '## Technical Reference',
    'A short bullet list of the key files involved (relative paths), one short line',
    'each. This is the ONLY section where technical detail is allowed.',
    '',
    '## Notes for Other Sessions',
    'A few bullet points of cross-cutting facts (shared auth patterns, DB naming,',
    'etc.) that future sub-module documentation sessions should know.',
    '',
    '## STRICT RULES',
    '- NEVER read or list anything under `.aiprojectmanager/` — those are internal',
    '  metadata files, not project code.',
    '- Do NOT explore the whole project or document other sub-modules.',
    '- Use RELATIVE paths only (e.g. `app/auth/login.tsx`), never absolute paths.',
    '- Partial understanding is acceptable — if something is unclear, say so',
    '  briefly instead of hunting endlessly. Prefer finishing over completeness.',
    '- Do NOT wrap the whole document in a code fence.',
  ].join('\n');
}

function buildRollupPrompt(
  featureName: string,
  subDocs: { name: string; docPath: string }[],
): string {
  const subList = subDocs
    .map((s) => `- ${s.name} → \`${s.docPath}\``)
    .join('\n');
  return [
    `Your task is to write a SUMMARY of the "${featureName}" feature.`,
    '',
    'The following sub-module documentation files were already written. Read one',
    'or two of them (RELATIVE paths, read_file) to ground your understanding:',
    '',
    subList,
    '',
    '## Audience & Tone',
    'Write for a NON-TECHNICAL business stakeholder. Explain what this feature does',
    'for users and the business in plain language. Avoid jargon, file names, and',
    'code. Prefer concrete examples.',
    '',
    '## Output',
    'Produce the summary as your FINAL RESPONSE text. Do NOT call any tool to save',
    'it — the system saves your response automatically. Use these sections:',
    '',
    `# ${featureName}`,
    '',
    '## Overview',
    'What this feature does for users and the business (a short paragraph).',
    '',
    '## What You Can Do',
    'A bullet list of the capabilities (the sub-modules), each described in plain',
    'terms.',
    '',
    '## How It Flows',
    'The typical user journey across the sub-modules, in everyday language.',
    '',
    '## Business Rules',
    'The key rules and conditions that span the whole feature, with examples.',
    '',
    '## STRICT RULES',
    '- NEVER read or list anything under `.aiprojectmanager/` except the specific',
    '  sub-module doc files listed above.',
    '- Use RELATIVE paths only. Do NOT wrap the document in a code fence.',
  ].join('\n');
}

function simpleHash(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    hash = (hash << 5) - hash + c;
    hash |= 0;
  }
  return String(Math.abs(hash));
}

function capMemory(memory: string): string {
  if (memory.length <= MAX_MEMORY_CHARS) return memory;
  const truncated = memory.slice(0, MAX_MEMORY_CHARS);
  const lastNewline = truncated.lastIndexOf('\n');
  return (
    (lastNewline > MAX_MEMORY_CHARS * 0.5
      ? truncated.slice(0, lastNewline)
      : truncated) + '\n\n[Memory truncated — older entries pruned.]'
  );
}

function extractJson(text: string): object | null {
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
  if (fence && fence[1].includes('{')) t = fence[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end === -1) return null;
  try {
    return JSON.parse(t.slice(start, end + 1)) as object;
  } catch {
    return null;
  }
}

function extractNotesForMemory(text: string): string {
  const marker = '## Notes for Other Sessions';
  const idx = text.indexOf(marker);
  if (idx === -1) return '';
  let notes = text.slice(idx + marker.length);
  // Stop at the next H2 section if any
  const nextSection = notes.indexOf('\n## ');
  if (nextSection !== -1) notes = notes.slice(0, nextSection);
  notes = notes.trim();
  return notes.length > 600 ? notes.slice(0, 600) + '…' : notes;
}

function stripNotesSection(text: string): string {
  const marker = '## Notes for Other Sessions';
  const idx = text.indexOf(marker);
  if (idx === -1) return text.trim();
  const after = text.slice(idx + marker.length);
  const nextSection = after.indexOf('\n## ');
  if (nextSection === -1) {
    // Notes section runs to the end — drop everything from the marker.
    return text.slice(0, idx).trim();
  }
  // Remove just the notes block, keep any sections that follow.
  return (text.slice(0, idx) + after.slice(nextSection + 1)).trim();
}

function normalizeMarkdown(raw: string): string {
  let text = raw.trim();
  const fenceMatch = text.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/);
  if (fenceMatch) text = fenceMatch[1].trim();
  return text;
}

@Injectable()
export class FeatureDocumentationService {
  private readonly logger = new Logger(FeatureDocumentationService.name);
  private readonly runs = new Map<string, { cancelFlag: boolean }>();

  constructor(private readonly aiService: AiService) {}

  // ---- Progress file I/O ----

  /** The legacy project folder; feature docs move to boards in a later slice. */
  getWorkspaceRoot(projectId: string): string {
    return this.aiService.getProjectFolderRoot(projectId);
  }

  getProgress(projectId: string): FeaturesProgress | null {
    const filePath = this.progressPath(projectId);
    if (!fs.existsSync(filePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as FeaturesProgress;
    } catch {
      return null;
    }
  }

  private writeProgress(projectId: string, progress: FeaturesProgress): void {
    const filePath = this.progressPath(projectId);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      filePath,
      `${JSON.stringify(progress, null, 2)}\n`,
      'utf-8',
    );
  }

  private progressPath(projectId: string): string {
    const wsRoot = this.aiService.getProjectFolderRoot(projectId);
    return path.join(wsRoot, CONTEXT_DIR, PROGRESS_FILE);
  }

  private workspacePath(projectId: string, ...segments: string[]): string {
    return path.join(
      this.aiService.getProjectFolderRoot(projectId),
      ...segments,
    );
  }

  // ---- Features helper ----

  private featuresFilePath(projectId: string): string {
    return path.join(
      this.aiService.getProjectFolderRoot(projectId),
      CONTEXT_DIR,
      'features.json',
    );
  }

  // ---- Start / cancel ----

  start(projectId: string): string {
    if (this.runs.has(projectId)) return 'already-running';

    this.runs.set(projectId, { cancelFlag: false });

    void this.run(projectId, this.runs.get(projectId)!)
      .catch((err) => {
        this.logger.error(
          `Documentation run failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      })
      .finally(() => {
        this.runs.delete(projectId);
      });

    return 'started';
  }

  cancel(projectId: string): void {
    const entry = this.runs.get(projectId);
    if (entry) {
      entry.cancelFlag = true;
      this.logger.log(`Cancel requested for project ${projectId}`);
    }
  }

  // ---- Main run loop ----

  private async run(
    projectId: string,
    control: { cancelFlag: boolean },
  ): Promise<void> {
    const projectName = 'project'; // used in agent title only

    // Load features
    const features = this.aiService.getProjectFeatures(projectId).features;
    if (features.length === 0) {
      this.logger.warn(`No features discovered for project ${projectId}`);
      return;
    }

    const featuresHash = simpleHash(JSON.stringify(features));

    // Build a fileHints lookup keyed by featureId/subModuleId
    const hintLookup = new Map<string, string[]>();
    for (const f of features) {
      for (const s of f.subModules) {
        hintLookup.set(`${f.id}/${s.id}`, s.fileHints ?? []);
      }
    }

    // Load or create progress tracker
    let progress = this.getProgress(projectId);

    if (!progress || progress.featuresHash !== featuresHash) {
      progress = this.initProgress(features, featuresHash);
      this.writeProgress(projectId, progress);
    }

    // Phase 1: Plan (only if not already done and not resuming a running run)
    if (progress.status !== 'running' && progress.status !== 'done') {
      progress.status = 'planning';
      this.writeProgress(projectId, progress);

      progress.orderedPlan = await this.plan(projectId, features, control);
      if (control.cancelFlag) {
        progress.status = 'cancelled';
        this.writeProgress(projectId, progress);
        return;
      }

      // Initialise items
      for (const item of progress.orderedPlan) {
        const key = this.itemKey(item.featureId, item.subModuleId);
        if (!progress.items[key]) {
          progress.items[key] = {
            status: 'pending',
            docPath: this.docPath(item.featureId, item.subModuleId),
            attempts: 0,
            updatedAt: new Date().toISOString(),
          };
        }
      }
      this.writeProgress(projectId, progress);
    }

    // Phase 2: Execute
    progress.status = 'running';
    progress.runStartedAt = new Date().toISOString();
    this.writeProgress(projectId, progress);

    for (const item of progress.orderedPlan) {
      if (control.cancelFlag) {
        progress.status = 'cancelled';
        this.writeProgress(projectId, progress);
        return;
      }

      const key = this.itemKey(item.featureId, item.subModuleId);
      const entry = progress.items[key];
      if (!entry || entry.status === 'done') continue;

      entry.status = 'running';
      entry.attempts = (entry.attempts ?? 0) + 1;
      entry.updatedAt = new Date().toISOString();
      entry.error = undefined;
      this.writeProgress(projectId, progress);

      const result = await this.documentSubModule(
        projectId,
        projectName,
        item,
        hintLookup.get(key) ?? [],
        progress.projectMemory,
        control,
      );

      if (result.docWritten) {
        entry.status = 'done';
        if (result.notes) {
          progress.projectMemory = capMemory(
            progress.projectMemory +
              (progress.projectMemory ? '\n' : '') +
              result.notes,
          );
        }
      } else {
        entry.error = result.error ?? 'Unknown error';
        if ((entry.attempts ?? 0) >= MAX_RETRIES_PER_ITEM) {
          entry.status = 'failed';
        } else {
          entry.status = 'pending'; // retry next loop
        }
      }

      entry.updatedAt = new Date().toISOString();
      this.writeProgress(projectId, progress);
    }

    if (control.cancelFlag) {
      progress.status = 'cancelled';
      this.writeProgress(projectId, progress);
      return;
    }

    // Phase 3: Feature rollups
    for (const feature of features) {
      if (control.cancelFlag) {
        progress.status = 'cancelled';
        this.writeProgress(projectId, progress);
        return;
      }

      const subDocs = progress.orderedPlan
        .filter((p) => p.featureId === feature.id)
        .map((p) => ({
          name: p.subModuleName,
          docPath:
            progress.items[this.itemKey(p.featureId, p.subModuleId)]?.docPath ??
            '',
        }))
        .filter((s) => s.docPath);

      if (subDocs.length === 0) continue;

      const rollup = progress.featureRollups[feature.id] ?? {
        status: 'pending' as const,
        path: this.rollupPath(feature.id),
        attempts: 0,
        updatedAt: new Date().toISOString(),
      };

      if (rollup.status === 'done') continue;

      rollup.status = 'running';
      rollup.attempts = (rollup.attempts ?? 0) + 1;
      rollup.updatedAt = new Date().toISOString();
      progress.featureRollups[feature.id] = rollup;
      this.writeProgress(projectId, progress);

      const ok = await this.rollupFeature(
        projectId,
        projectName,
        feature.name,
        subDocs,
        rollup.path,
        control,
      );
      rollup.status = ok ? 'done' : 'failed';
      rollup.updatedAt = new Date().toISOString();
      this.writeProgress(projectId, progress);
    }

    const allDone = Object.values(progress.items).every(
      (i) => i.status === 'done',
    );
    progress.status = allDone ? 'done' : 'idle';
    this.writeProgress(projectId, progress);
  }

  // ---- Init ----

  private initProgress(
    features: ProjectFeature[],
    featuresHash: string,
  ): FeaturesProgress {
    const items: Record<string, ItemProgress> = {};
    const rollups: Record<string, RollupProgress> = {};

    for (const f of features) {
      for (const s of f.subModules) {
        items[this.itemKey(f.id, s.id)] = {
          status: 'pending',
          docPath: this.docPath(f.id, s.id),
          attempts: 0,
          updatedAt: new Date().toISOString(),
        };
      }
      rollups[f.id] = {
        status: 'pending',
        path: this.rollupPath(f.id),
        attempts: 0,
        updatedAt: new Date().toISOString(),
      };
    }

    return {
      status: 'idle',
      runStartedAt: '',
      orderedPlan: [],
      projectMemory: '',
      items,
      featureRollups: rollups,
      featuresHash,
    };
  }

  // ---- Planning session ----

  private async plan(
    projectId: string,
    features: ProjectFeature[],
    control: { cancelFlag: boolean },
  ): Promise<PlanItem[]> {
    const featuresData: {
      featureId: string;
      featureName: string;
      subModules: { subModuleId: string; subModuleName: string }[];
    }[] = features.map((f) => ({
      featureId: f.id,
      featureName: f.name,
      subModules: f.subModules.map((s) => ({
        subModuleId: s.id,
        subModuleName: s.name,
      })),
    }));

    const prompt = `${PLANNING_PROMPT}\n\nFEATURES DATA:\n${JSON.stringify(featuresData, null, 2)}`;

    const projectName = 'project';
    const agent = await this.aiService.createProjectFolderAgent(
      projectId,
      projectName,
      'project-assistant',
    );

    let fullText = '';
    for await (const event of agent.generateStream(prompt, [], {
      temperature: 0.3,
      maxTokens: 4096,
    })) {
      if (event.type === 'text') fullText += event.content;
      if (control.cancelFlag) return [];
    }

    const parsed = extractJson(fullText);
    const rawPlan = (parsed as { plan?: PlanItem[] } | null)?.plan;

    if (!rawPlan || !Array.isArray(rawPlan)) {
      this.logger.warn(
        `Planner did not return a valid plan (first 300 chars: ${fullText.slice(0, 300)}) — falling back to default order`,
      );
      return this.defaultPlan(features);
    }

    // Validate that every (featureId, subModuleId) is present
    const expected = new Set<string>();
    for (const f of features) {
      for (const s of f.subModules) {
        expected.add(`${f.id}::${s.id}`);
      }
    }
    const got = new Set(rawPlan.map((p) => `${p.featureId}::${p.subModuleId}`));
    if (expected.size !== got.size || ![...expected].every((k) => got.has(k))) {
      this.logger.warn(
        'Planner returned incomplete plan — falling back to default order',
      );
      return this.defaultPlan(features);
    }

    return this.enrichPlan(rawPlan, features);
  }

  private enrichPlan(
    rawPlan: PlanItem[],
    features: ProjectFeature[],
  ): PlanItem[] {
    const lookup = new Map<string, string>();
    const subLookup = new Map<string, string>();
    for (const f of features) {
      lookup.set(f.id, f.name);
      for (const s of f.subModules) {
        subLookup.set(s.id, s.name);
      }
    }
    return rawPlan.map((item) => ({
      ...item,
      featureName:
        item.featureName ?? lookup.get(item.featureId) ?? item.featureId,
      subModuleName:
        item.subModuleName ??
        subLookup.get(item.subModuleId) ??
        item.subModuleId,
    }));
  }

  private defaultPlan(features: ProjectFeature[]): PlanItem[] {
    const plan: PlanItem[] = [];
    for (const f of features) {
      for (const s of f.subModules) {
        plan.push({
          featureId: f.id,
          featureName: f.name,
          subModuleId: s.id,
          subModuleName: s.name,
        });
      }
    }
    return plan;
  }

  // ---- Sub-module documentation session ----

  private async documentSubModule(
    projectId: string,
    projectName: string,
    item: PlanItem,
    fileHints: string[],
    projectMemory: string,
    control: { cancelFlag: boolean },
  ): Promise<{ docWritten: boolean; notes: string; error?: string }> {
    const docPath = this.docPath(item.featureId, item.subModuleId);
    const prompt = buildDocumentationPrompt(
      item.featureName,
      item.subModuleName,
      fileHints,
      projectMemory,
    );

    const agent = await this.aiService.createProjectFolderAgent(
      projectId,
      projectName,
      'project-assistant',
    );

    this.logger.log(
      `Documenting ${item.featureName} / ${item.subModuleName} → ${docPath}`,
    );

    let fullText = '';
    try {
      for await (const event of agent.generateStream(prompt, [], {
        temperature: 0.3,
        maxTokens: 8192,
      })) {
        if (event.type === 'text') fullText += event.content;
        if (control.cancelFlag)
          return { docWritten: false, notes: '', error: 'Cancelled' };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Session error for ${item.subModuleName}: ${msg}`);
      return { docWritten: false, notes: '', error: msg };
    }

    const markdown = normalizeMarkdown(fullText);
    if (!markdown || markdown.length < 20) {
      this.logger.warn(
        `Empty documentation for ${item.subModuleName} — head: ${fullText.slice(0, 200)}`,
      );
      return {
        docWritten: false,
        notes: '',
        error: 'The assistant returned no documentation content.',
      };
    }

    // Save the response text directly (same pattern as context docs).
    // Extract cross-session notes first, then strip them so the saved doc is
    // clean, reader-facing business content.
    const notes = extractNotesForMemory(markdown);
    const readerDoc = stripNotesSection(markdown);
    this.writeWorkspaceFile(projectId, docPath, `${readerDoc}\n`);

    this.logger.log(`Documented: ${docPath}`);
    return { docWritten: true, notes };
  }

  // ---- Feature rollup session ----

  private async rollupFeature(
    projectId: string,
    projectName: string,
    featureName: string,
    subDocs: { name: string; docPath: string }[],
    rollupPath: string,
    control: { cancelFlag: boolean },
  ): Promise<boolean> {
    const prompt = buildRollupPrompt(featureName, subDocs);
    const agent = await this.aiService.createProjectFolderAgent(
      projectId,
      projectName,
      'project-assistant',
    );

    this.logger.log(`Rolling up feature: ${featureName} → ${rollupPath}`);

    let fullText = '';
    try {
      for await (const event of agent.generateStream(prompt, [], {
        temperature: 0.3,
        maxTokens: 8192,
      })) {
        if (event.type === 'text') fullText += event.content;
        if (control.cancelFlag) return false;
      }
    } catch (err) {
      this.logger.error(
        `Rollup failed for ${featureName}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }

    const markdown = normalizeMarkdown(fullText);
    if (!markdown || markdown.length < 20) {
      this.logger.warn(`Empty rollup for ${featureName}`);
      return false;
    }

    this.writeWorkspaceFile(projectId, rollupPath, `${markdown}\n`);
    return true;
  }

  private writeWorkspaceFile(
    projectId: string,
    relPath: string,
    content: string,
  ): void {
    const absPath = this.workspacePath(projectId, relPath);
    const dir = path.dirname(absPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(absPath, content, 'utf-8');
  }

  // ---- Path helpers ----

  private docPath(featureId: string, subModuleId: string): string {
    const fSlug = slugify(featureId);
    const sSlug = slugify(subModuleId);
    return path.posix.join(
      CONTEXT_DIR,
      FEATURES_DOC_SUBDIR,
      fSlug,
      `${sSlug}.md`,
    );
  }

  private rollupPath(featureId: string): string {
    const fSlug = slugify(featureId);
    return path.posix.join(
      CONTEXT_DIR,
      FEATURES_DOC_SUBDIR,
      fSlug,
      '_summary.md',
    );
  }

  private itemKey(featureId: string, subModuleId: string): string {
    return `${featureId}/${subModuleId}`;
  }
}
