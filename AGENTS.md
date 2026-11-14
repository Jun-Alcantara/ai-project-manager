# AGENTS.md

> See also: [DESIGN.md](./DESIGN.md) — component design workflow. Always check `/component-showcase` before building new UI.

## Repo layout
Multi-app repo, no root manifest/workspace tooling. Each app is standalone — run commands **inside** the app dir, not root. Not a git repo yet.

```
aiproject-manager/
├─ frontend/   Next.js web app (port 3000)
├─ backend/    NestJS API (port 3001)
├─ AGENTS.md
└─ DESIGN.md
```

### `frontend/src/`
```
app/
  layout.tsx                Root layout — wraps app in AuthProvider, sets <body suppressHydrationWarning>
  globals.css               Tailwind + HeroUI CSS setup (import order matters, see below)
  login/ · invite/[token]/  Auth pages (public) — no open sign-up; accounts come from invites
  (dashboard)/              Route group behind auth (layout.tsx redirects to /login if no user)
    layout.tsx              Sidebar nav + auth guard
    page.tsx                Dashboard home
    repositories/page.tsx   GitHub accounts + repos UI
    admin/agents/             Agent management (list + detail with debug logging toggle)
    projects/[id]/kanban/   Kanban home — board rail, triage tiles, cross-board task list
      [boardId]/            One board — columns, drag and drop, inline task detail
  component-showcase/       Living UI reference — CHECK BEFORE building new UI (see DESIGN.md)
components/                 Shared components (theme-toggle, password-strength, showcase sections)
components/kanban/          Board + kanban-home primitives (flow bar, stat tile, board summary card, task list)
contexts/auth-context.tsx   useAuth() — JWT in localStorage("auth_token"), user in "auth_user"
lib/api.ts                  Single API client — all backend calls go through here
```

### `backend/src/` (NestJS, feature-module per folder)
```
main.ts            Bootstrap — CORS (FRONTEND_URL), global ValidationPipe, listens on PORT ?? 3001
app.module.ts      Root module — ConfigModule + TypeORM (postgres, migrations run on boot, synchronize off)
auth/              login → JWT (8 days, 30 with "keep me logged in"; see auth/session-ttl.ts). jwt.strategy.ts + jwt-auth.guard.ts protect routes. dto/ for validation
users/             UsersService (user lookup/creation)
github/            OAuth + PAT linking, token encryption (AES-256-GCM), repo sync via octokit
repositories/      Repository query service
kanban/            Boards, columns, tags, tasks, comments (KanbanController + KanbanService), dto/
ai/                AI engine, agents, tools, chat, feature documentation
  agents/            AgentsService (DB CRUD + seed), template-variables.ts (handlebars prompt templates)
  engine/            AI engine adapters (OpenCode, Anthropic)
  tools/             AITool implementations (file ops, code search, explore, write document)
entities/          TypeORM entities: user, github-account, repository, project, agent, chat-session,
                   chat-message, tool-call (+ index.ts barrel)
```

## How frontend & backend connect
- Frontend talks to backend **only** through `frontend/src/lib/api.ts`. Base URL from `NEXT_PUBLIC_API_URL` (`frontend/.env.local`, default `http://localhost:3001`). Add new endpoints there, not ad-hoc `fetch`.
- **Auth:** login (and accepting an invite) return a JWT. It expires a fixed time after sign-in — 8 days, or 30 with "Keep me logged in" — and activity does not extend it; `api.ts` stores it in `localStorage("auth_token")` and sends `Authorization: Bearer <token>`. On `401` it clears storage and redirects to `/login`. Backend validates via `JwtAuthGuard` + `jwt.strategy.ts`.
- **CORS:** backend allows `FRONTEND_URL` (default `http://localhost:3000`) with credentials.
- **GitHub OAuth redirect flow:** browser navigates to `${API_BASE}/api/auth/github` (full-page, not fetch); backend redirects to GitHub, handles the callback, then redirects back to `/repositories?connected=true` (or `?error=`).
- **DB:** TypeORM with **migrations**, in `backend/src/migrations/`. `migrationsRun` defaults to `true` (`DB_MIGRATIONS_RUN`), so every pending migration applies on each backend boot — watch mode restarts on save, so a new migration file runs as soon as you write it. `synchronize` is **off** unless `DB_SYNCHRONIZE=true` (`app.module.ts`); leaving it on lets a stray entity edit silently drop a column in production, which is why `.env.example` and `render.yaml` both ship it `false`.
- **A schema change requires a migration.** Editing an entity alone changes nothing. Add the entity change *and* a `backend/src/migrations/<timestamp>-<Name>.ts` whose timestamp is higher than every existing one, then let the backend restart to apply it. Follow the idempotent house style (`CREATE INDEX IF NOT EXISTS`, a `pg_constraint` probe before adding a constraint) — migrations re-run against databases in different states.

## Agent System

### Agent storage
Agents are stored in the `agents` table (TypeORM entity). The old hardcoded `agent-registry.ts` is gone — all agents come from the DB.

- **Global agents** (`projectId = NULL`) — available to all projects. Built-in agents are seeded on `onModuleInit()` via upsert in `AgentsService`.
- **Project-scoped agents** (`projectId` set) — visible only to that project, soft-deletable via `DELETE /api/projects/:projectId/chat/agents/:agentId`.
- **Soft delete** — `isActive = false`. Global built-in agents cannot be deactivated.
- **Default fallback** — `AgentsService.getDefaultAgentId()` returns the first active global built-in agent. Unknown `agentId` in a session falls back to this default.

### Built-in agents (seeded on boot)
| ID | Name | Tools |
|---|---|---|
| `project-assistant` | Project Assistant | `read_file`, `list_directory`, `search_code`, `explore_codebase` |
| `business-analyst` | Business Analyst | above + `write_document` |
| `slack-assistant` | Slack Assistant | `read_file`, `list_directory`, `search_code`, `explore_codebase` (no `write_document`) |

The Slack agent is instructed to format all responses in Slack `mrkdwn` syntax (`*bold*`, `_italic_`, `` `code` ``, `\n` newlines, etc.) and stay concise.

### System prompt templates
System prompts use `{{handlebars}}` placeholders resolved at runtime via `resolveTemplate()` in `template-variables.ts`:
- `{{projectName}}` — the project's name
- `{{workspaceRoot}}` — absolute path to the cloned workspace

No stored JS functions. Register new variables in the `TEMPLATE_VARIABLES` map.

### Tool mapping
Agent `toolNames` is a `jsonb` array of string keys. At runtime, `AgentsService.resolveToolsFromNames()` maps them through a shared `Map<string, AITool>` provided by `AiService.ensureToolMap()`. Tools are defined in `backend/src/ai/tools/`.

### Debug logging (`ToolCall` table)
Each agent has an `isDebugLogging` boolean (default `false`). Toggle per-agent via `PATCH /api/agents/:id/debug-logging` or the Switch on the admin agent detail page.

- **Off (default):** Only `user` / `assistant` `ChatMessage` rows are saved. Tool calls are summarized in the assistant message's `metadata.toolCalls` JSONB.
- **On:** Every tool call creates a `ToolCall` row (entity: `backend/src/entities/tool-call.entity.ts`). Fields: `sessionId`, `toolName`, `input` (jsonb), `output` (text), `error`, `status` (`running` / `success` / `error`), `startedAt`, `completedAt`, `durationMs`. The tool call row is created on `tool_call` event, updated with output + duration on `tool_progress` event, and back-linked to the assistant `ChatMessage` after the exchange completes.

### Admin routes (frontend)
- **`/admin/agents`** — list all agents (global + project-scoped) in a card grid. Each card shows name, description, type badge (Built-in/Custom), scope badge (Global/Project), and tool chips.
- **`/admin/agents/[id]`** — full agent detail. Shows the system prompt (monospace `<pre>` block), tools list, metadata grid, and a **Debug Logging** toggle (HeroUI `Switch`).

### API endpoints (global, not project-scoped)
| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/agents` | JWT | List all agents (including inactive) |
| `GET` | `/api/agents/:id` | JWT | Full agent including `systemPromptTemplate` |
| `PATCH` | `/api/agents/:id/debug-logging` | JWT | `{ enabled: boolean }` — toggle debug logging |
| `POST` | `/api/projects/:projectId/chat/agents` | JWT | Create project-scoped agent |
| `PUT` | `/api/projects/:projectId/chat/agents/:agentId` | JWT | Update agent |
| `DELETE` | `/api/projects/:projectId/chat/agents/:agentId` | JWT | Soft-deactivate agent |

## Kanban

### Screens (frontend)
- **`/projects/:id/kanban`** — the project's work queue, not a folder listing. A board rail (one `BoardSummaryCard` per board, each with a `FlowBar` of its own column counts), five triage tiles that are filter presets rather than readouts, and a two-tab body whose **default** tab is one searchable, filterable, sortable, groupable task list spanning every board. Thin `page.tsx` shell + `kanban-home-client.tsx`. Every view option lives in the URL (`?tab`, `?q`, `?boards`, `?assignees`, `?status`, `?tags`, `?due`, `?flags`, `?sort`, `?dir`, `?groupBy`), written with `router.replace` and stripped when it equals the default, so a filtered view is shareable.
- **`/projects/:id/kanban/:boardId`** — one board: columns, drag and drop, and the inline task detail opened by `?taskId=`. Rows on the home screen navigate here instead of duplicating the task modal.

Board create and delete live on the home screen (header button, per-card kebab). It is the only surface in the product that can make or destroy a board, and its empty state is the only way into kanban for a project with none.

### API endpoints (project-scoped, on `KanbanController`)
All of these inherit `JwtAuthGuard` + `ModuleAccessGuard` + `@RequireModule('kanban')` from the class decorators. Paths are relative to `/api/projects/:projectId/kanban`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/overview` | JWT | Every board, column, tag and top-level task in the project in one request — what the kanban home screen loads. Task bodies are dropped and replaced with `hasDescription: boolean`; there is no `LIMIT`, because subtask counts are derived in JS from the whole set. |
| `PATCH` | `/boards/:boardId/tasks/:taskId/transfer` | JWT | `{ toBoardId, toColumnId, tagMode?: 'match' \| 'drop' }` — move a card to another board in the **same project**. One transaction: subtasks follow, tags are re-matched onto the destination board by name, notifications and embedding chunks are repointed. Returns `{ task, tagsMatched, tagsDropped, subtasksMoved }`. |

`/boards/:boardId/tasks/:taskId/move` stays at two fields (`columnId`, `position`): it is the drag hot path, and the global `ValidationPipe` (`whitelist: true`, `main.ts`) strips a stray `boardId` from it rather than honouring it. Cross-board moves go through `/transfer`, never through `/move`. A transfer publishes `task.removed` to the source board — the frontend hand-mirrors the `BoardEvent` union in `board-client.tsx`, so adding a variant to `backend/src/events/realtime.types.ts` does **not** propagate; edit both.

## Tech stack
- **Frontend:** Next.js 16 (App Router, Turbopack) · React 19 · TypeScript · Tailwind CSS v4 · HeroUI v3. `src/` dir, import alias `@/*`.
- **Backend:** NestJS 11 · TypeScript · TypeORM · PostgreSQL · Passport JWT · octokit.

## Commands (run inside the app dir)
### `frontend/`
- `npm run dev` — dev server (Turbopack)
- `npm run build` — prod build; also runs TypeScript typecheck (no standalone typecheck script)
- `npm run lint` — ESLint (`eslint-config-next`)
- No test runner configured. Do not assume one exists; add + document it before writing tests.

### `backend/`
- `npm run start:dev` — dev server, watch mode (auto-restart; runs pending migrations on every boot)
- `npm run build` — `nest build` (also typechecks)
- `npm run lint` — ESLint (auto-fix)
- `npm run test` — Jest (unit); `npm run test:e2e` for e2e. Requires a running PostgreSQL.

## HeroUI v3 (NOT v2 / NextUI — patterns differ)
- No `<Provider>` wrapper needed; it is Tailwind-native, no CSS-in-JS.
- Setup is CSS-only in `src/app/globals.css`: `@import "@heroui/styles";` must come **immediately after** `@import "tailwindcss";` (order matters).
- Compound components: `Card.Header`, `Card.Title`, `Card.Content`, etc.
- `Button` uses a single `variant` prop (`primary` | `secondary` | `tertiary` | `outline` | `ghost` | `danger` | `danger-soft`) — there is **no** `color` prop.
- Theming is class-driven (`.dark` / `[data-theme]`), applied via CSS only.

## Gotchas
- `<body>` in `src/app/layout.tsx` has `suppressHydrationWarning` to absorb browser-extension attribute injection. Keep it.
