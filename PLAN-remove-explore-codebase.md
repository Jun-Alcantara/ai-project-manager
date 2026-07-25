# Plan: Remove `explore_codebase` — Agents Do Own Exploration

## Problem

The `explore_codebase` tool spawns a sub-agent (`opencode run`) process from within an already-running AI agent session. This is:
- **Expensive**: Two AI sessions running simultaneously (parent + child opencode)
- **Slow**: Sub-process startup, JSON-lines I/O, temp dir management
- **Fragile**: Depends on `opencode` binary on PATH, `DEEPSEEK_API_KEY` env var, Docker/native availability
- **Non-deterministic**: The sub-agent has its own system prompt separate from the parent agent's context

## Solution

Remove the `explore_codebase` tool entirely. Instead, have agents perform codebase exploration directly using the tools they already have: `read_file`, `list_directory`, and `search_code`. The parent AI engine already supports up to 50 tool-calling turns per message — this is sufficient for even complex multi-step exploration.

---

## Step 1: Remove `explore_codebase` from the Tool Map

**File:** `backend/src/ai/ai.service.ts`

1. Remove imports (lines 19-22):
   ```diff
   - import {
   -   exploreCodebaseTool,
   -   initExploreCodebaseTool,
   - } from './tools/explore-codebase.tool';
   ```

2. Remove tool registration in `ensureToolMap()` (lines 262-264, 272):
   ```diff
     private ensureToolMap(): void {
       const apiKey = this.getApiKey();
   -   if (!exploreCodebaseTool) {
   -     initExploreCodebaseTool(apiKey);
   -   }
       if (this.toolMapReady) return;
       
       const map = new Map<string, AITool>();
       map.set(readFileTool.name, readFileTool);
       map.set(listDirectoryTool.name, listDirectoryTool);
       map.set(searchCodeTool.name, searchCodeTool);
       map.set(writeDocumentTool.name, writeDocumentTool);
   -   map.set(exploreCodebaseTool.name, exploreCodebaseTool);
       ...
     }
   ```

**File:** `backend/src/ai/tools/explore-codebase.tool.ts`

Delete this entire file (312 lines). No other code depends on it except the import in `ai.service.ts` (removed above).

---

## Step 2: Update Built-in Agent Definitions

**File:** `backend/src/ai/agents/agents.service.ts`

### 2a. Remove `explore_codebase` from toolNames arrays

| Agent | Line to remove |
|---|---|
| `project-assistant` | line 61: `'explore_codebase',` |
| `business-analyst` | line 130: `'explore_codebase',` |
| `slack-assistant` | line 191: `'explore_codebase',` |

### 2b. Rewrite system prompt templates

Remove all mentions of `explore_codebase` and replace the delegation guidance with instructions for direct exploration.

#### `project-assistant` (lines 33-56)

Replace the TOOLS section:
```diff
  TOOLS:
  You have access to code exploration tools. Use them to:
  - `read_file`: Read file contents (with optional line range)
  - `list_directory`: List files and subdirectories
  - `search_code`: Search for text/regex patterns in the workspace
- - `explore_codebase`: Delegate complex multi-step exploration/analysis to a sub-agent.
-   Use this for tasks that require reading many files, searching for patterns,
-   and synthesizing findings. This saves you turns and is ideal for deep code analysis.

  Always explore the relevant files before answering questions about
  the codebase. Use `list_directory` to understand the project structure,
  then `read_file` to examine specific files, and `search_code` to find
- specific patterns. For complex multi-file analysis, delegate to `explore_codebase`.
+ specific patterns. For complex multi-file analysis, use a combination of
+ `search_code` to locate relevant files, then `read_file` to inspect them in detail.

  RULES:
  - All file paths are relative to the workspace root.
  - Be concise. Reference file paths and line numbers when explaining code.
  - If you need to see a file, read it — don't guess its contents.
+ - You have up to 50 tool-calling turns. Use them efficiently:
+   start broad with `list_directory`/`search_code`, then narrow down with `read_file`.
```

#### `business-analyst` (lines 70-125)

Remove lines 80-81 and 90-91 that reference `explore_codebase`:
```diff
  TOOLS:
  - `read_file`: Read file contents.
  - `list_directory`: List files and subdirectories.
  - `search_code`: Search for text/regex patterns.
- - `explore_codebase`: Delegate complex multi-step exploration to a sub-agent.
  - `write_document`: Save a Markdown (.md) deliverable — BRDs, functional specs, process flows,
    meeting notes, action plans, etc. Write to e.g. «docs/business-requirements.md».

  WHEN TO USE TOOLS:
  - Do NOT use tools by default. Only explore the codebase, read files, or search when the
    user's request actually requires grounding in the project (e.g. "document the auth flow",
    "write a BRD for the payments module", "what processes does this app support?").
  - For greetings, small talk, clarifying questions, or general BA advice, just reply directly
    in a sentence or two. Never scan the codebase to respond to "hi", "hello", "thanks", etc.
- - Prefer the lightest tool for the job: a single `read_file`/`search_code` over
-   `explore_codebase`. Reserve `explore_codebase` for genuinely broad, multi-file analysis.
+ - Prefer the lightest tool for the job: a single `read_file` or `search_code`.
+   For broader analysis, chain `search_code` → `read_file` → `search_code` in sequence.
  - When a request is ambiguous, ask a brief clarifying question before doing any exploration.
```

#### `slack-assistant` (lines 140-195)

Remove lines 170-171 and 178:
```diff
  TOOLS:
  - `read_file`: Read file contents (with optional line range).
  - `list_directory`: List files and subdirectories.
  - `search_code`: Search for text/regex patterns in the workspace.
- - `explore_codebase`: Delegate complex multi-step exploration to a sub-agent.
-   Use for tasks requiring many file reads, patterns, and synthesis.
  - `slack_fetch_history`: Fetch recent messages from this Slack channel or thread.
    Use when you need context about what was discussed before the current question.
    Accepts an optional `limit` parameter (default 10, max 50).

  TOOL USAGE:
  - Always explore the relevant files before answering codebase questions.
- - Prefer the lightest tool: `search_code`/`read_file` before `explore_codebase`.
+ - Start broad with `search_code`, then inspect specific files with `read_file`.
+   Chain multiple tools as needed — you have plenty of turns.
  - Reference file paths and line numbers in your responses.
```

---

## Step 3: Update Prompt Templates That Reference `explore_codebase`

**File:** `backend/src/ai/ai.service.ts`

### 3a. `FEATURES_DISCOVERY_PROMPT` (line 63-64)

```diff
  Explore the workspace with your tools (list_directory, read_file, search_code,
- explore_codebase) before answering. Inspect real code — routes, pages,
+ ) before answering. Inspect real code — routes, pages,
```

### 3b. `file-structure` context doc prompt (line 121-122)

```diff
  Explore the workspace with your tools (list_directory, read_file, search_code,
- explore_codebase) before writing. Inspect real paths — never guess.
+ ) before writing. Inspect real paths — never guess.
```

### 3c. `tech-stack` context doc prompt (line 164-165)

```diff
  Explore the workspace with your tools (list_directory, read_file, search_code,
- explore_codebase) before writing. Inspect real manifest and config files —
+ ) before writing. Inspect real manifest and config files —
```

---

## Step 4: Clean Up Frontend `explore_codebase` Special Cases

**File:** `frontend/src/app/(dashboard)/projects/[id]/chat/page.tsx`

There are 3 places where `explore_codebase` gets special treatment. All should be simplified to generic tool handling:

### 4a. `ToolCallCard` — lines 84-153

- **Line 85**: `const isExplore = toolCall.name === "explore_codebase";` → remove
- **Line 87**: `const [outputExpanded, setOutputExpanded] = useState(isExplore);` → `useState(false)`
- **Lines 93-95**: The auto-scroll effect for explore streams → remove
- **Line 136**: `toolCall.name === "explore_codebase" ? "Streaming output..." : "Tool output"` → just `"Tool output"`

```diff
  function ToolCallCard({ toolCall }: { toolCall: ToolCall }) {
-   const isExplore = toolCall.name === "explore_codebase";
    const [expanded, setExpanded] = useState(false);
-   const [outputExpanded, setOutputExpanded] = useState(isExplore);
+   const [outputExpanded, setOutputExpanded] = useState(false);
    const label = getToolLabel(toolCall.name, toolCall.input);
    const hasOutput = toolCall.output.length > 0;
    const outputRef = useRef<HTMLPreElement>(null);
    
-   useEffect(() => {
-     if (isExplore && outputExpanded && outputRef.current) {
-       outputRef.current.scrollTop = outputRef.current.scrollHeight;
-     }
-   }, [toolCall.output, isExplore, outputExpanded]);
    
    ...
-       {toolCall.name === "explore_codebase" ? "Streaming output..." : "Tool output"}
+       Tool output
    ...
  }
```

### 4b. `ToolCallsBubble` — lines 249-250

`isStreaming` check (line 250) is hardcoded to `explore_codebase`. Generalize to check whether the last tool call is still in progress based on its status, or remove:

```diff
  function ToolCallsBubble({ toolCalls }: { toolCalls: ToolCall[] }) {
-   const isStreaming = toolCalls.length > 0 && toolCalls[toolCalls.length - 1].name === "explore_codebase";
+   const isStreaming = toolCalls.length > 0 && toolCalls[toolCalls.length - 1].status === "running";
    
    return (
      <div className="flex justify-start">
        <div className="...">
          <span className="...">
-           {isStreaming ? "Exploring codebase..." : "Tool activity"}
+           {isStreaming ? "Running tools..." : "Tool activity"}
          </span>
    ...
  }
```

Note: Use the `ToolCall` entity's `status` field (`'running' | 'success' | 'error'`) — this is only set when debug logging is enabled for the agent. When disabled, `ToolCallsBubble` won't have status info, so the fallback should just show "Tool activity" unless we have explicit streaming info.

### 4c. `getToolLabel` — add generic fallback

Line 75-81 already has a generic fallback. The `explore_codebase` case was not special-cased there, so no change needed.

---

## Step 5: Database Considerations

**The `agents` table** — existing rows have `toolNames` JSONB arrays containing `"explore_codebase"`. After this change:

1. The `seedBuiltInAgents()` upsert (run on `onModuleInit()`) will automatically update the 3 built-in agents to remove `explore_codebase` from their `toolNames`.
2. **Custom project-scoped agents** — if any were created with `explore_codebase` in their `toolNames`, the tool resolution in `resolveToolsFromNames()` will silently skip unknown names (no crash), but the agent will be missing a tool it expected. This is acceptable — the agent just won't have that capability.

No migration is needed; the seeding handles built-in agents, and custom agents degrade gracefully.

---

## Step 6: Files to Delete

| File | Reason |
|---|---|
| `backend/src/ai/tools/explore-codebase.tool.ts` | Core implementation — no longer referenced after Step 1 |

---

## Step 7: Verification

1. **Backend typecheck**: `npm run build` in `backend/` — must pass
2. **Backend lint**: `npm run lint` in `backend/` — must pass
3. **Frontend typecheck + lint**: `npm run build` in `frontend/` — must pass
4. **Manual smoke test**: 
   - Click "Discover Features" on a project — should complete without `explore_codebase` calls
   - Chat with the Project Assistant — agent should explore code using `read_file`/`list_directory`/`search_code` directly
   - Chat with Slack Assistant and Business Analyst — same direct exploration
5. **Grep for remaining references**: `rg "explore_codebase"` across the whole repo should only return this plan file and no source files

---

## Files NOT affected

| File | Why safe |
|---|---|
| `backend/src/ai/opencode-runner.ts` | Used by `streamOpenCode()` for the standalone OpenCode mode in the UI — separate feature |
| `backend/src/ai/engine/opencode.engine.ts` | Not used anywhere, but separate concern |
| `backend/src/ai/claude-code-runner.ts` | Used by `streamClaudeCode()` — separate feature |
| `backend/src/ai/engine/anthropic.engine.ts` | Handles tool execution generically — any `AsyncIterable` tool works; removing `explore_codebase` just means one less tool in the map |
| `backend/src/ai/tools/file-tools.ts` | The direct tools (`read_file`, `list_directory`, `search_code`, `write_document`) remain unchanged |
| `opencode.json` (root) | Configures MCP servers for `opencode` CLI; still used by `streamOpenCode()` and `opencode-runner.ts` |

---

## Rollback

If exploration quality degrades (agents hit the 50-turn limit too often, or produce poorer results), the rollback path is simple:

1. Restore `explore-codebase.tool.ts` from git
2. Revert the import and registration lines in `ai.service.ts`
3. Revert agent `toolNames` and system prompts in `agents.service.ts`
4. Revert frontend special-case handling

No data migration, no schema changes.
