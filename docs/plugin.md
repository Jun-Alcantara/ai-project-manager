# Claude Code Plugin

The **AI Project Manager** Claude Code plugin (`ai-project-manager-plugin/`) connects a local
repository to a project in the web app. Once linked, Claude Code can read project context,
create and update kanban tasks and subtasks, move tasks between columns, and post comments —
without leaving the terminal.

---

## Architecture overview

```
┌──────────────────────┐   stdio JSON-RPC   ┌──────────────────┐   HTTP + SSE   ┌───────────────┐
│     Claude Code       │ ◄────────────────► │  mcp-server.js   │ ◄────────────► │   NestJS      │
│  (commands + skills)  │    MCP protocol    │  (bridge, node)  │  Bearer ppt_…  │   backend     │
└──────────────────────┘                    └────────┬─────────┘                └───────┬───────┘
                                                     │                                  │
                                            .ai-project-manager.json            McpController
                                            { "projectId": "<uuid>" }           McpService
                                            (per repo, next to .git)            KanbanService
```

Three moving parts:

1. **Plugin package** (`ai-project-manager-plugin/`) — plugin manifest, three slash commands,
   two skills, and a Node MCP bridge.
2. **MCP bridge** (`mcp-server.js`) — speaks MCP over stdio to Claude Code, and proxies
   everything to the backend over MCP/SSE. It also owns two *local* tools (`diagnostics`,
   `setup_project`) that work before a project is linked.
3. **Backend MCP endpoint** (`backend/src/ai/mcp/`) — an SSE MCP server scoped to a single
   project, authenticated with a project API token.

The bridge is deliberately thin: the tool catalogue (`tools/list`) and all tool execution are
proxied to the backend, so adding a tool server-side makes it available to the plugin without a
plugin release.

---

## Plugin package layout

| Path | Purpose |
|---|---|
| `.claude-plugin/plugin.json` | Manifest: name `thedevelofurr`, version, `userConfig` schema |
| `.mcp.json` | Registers the `ai-project-manager` MCP server (`node ${CLAUDE_PLUGIN_ROOT}/mcp-server.js`) |
| `mcp-server.js` | The stdio↔SSE bridge (no dependencies, plain Node) |
| `commands/setup.md` | `/setup` — link the directory or diagnose the link |
| `commands/board.md` | `/board` — list/inspect/create boards |
| `commands/task.md` | `/task` — create, update, move a task or add a comment |
| `skills/guide/SKILL.md` | Model-invoked overview: setup, tools, troubleshooting |
| `skills/kanban/SKILL.md` | Model-invoked kanban action reference and workflows |
| `DEPLOYMENT.md` | How to update a local install; what publishing still needs |

### User config

Set at install time and editable via `/plugin config thedevelofurr`:

| Key | Default | Notes |
|---|---|---|
| `api_url` | `http://localhost:3001` | Backend base URL. No env-var override — sourced only from user config. Point this at `https://thedevelofurr.online` to use production. |
| `api_token` | — | Required, marked `sensitive`. Project API token (`ppt_…`) from the web app: Project → Settings → MCP → Create Token. |

`.mcp.json` passes these to the bridge as `API_URL` / `API_TOKEN`, plus `PROJECT_DIR` =
`${CLAUDE_PROJECT_DIR}`.

### Per-repo link file

`<repo>/.ai-project-manager.json`, written by `setup_project`:

```json
{
  "projectId": "00000000-0000-0000-0000-000000000000",
  "createdAt": "2026-01-01T00:00:00.000Z"
}
```

Safe to commit — it contains no secrets, only the project ID, so teammates share the same link.

---

## Connection and auth flow

1. Claude Code launches `mcp-server.js` with `API_URL`, `API_TOKEN`, `PROJECT_DIR`.
2. On `tools/list`, the bridge reads `.ai-project-manager.json`.
   - **No `projectId`** → it advertises only the two local tools (`diagnostics`, `setup_project`).
   - **Linked** → it opens the SSE session and proxies `tools/list` to the backend.
3. SSE handshake: `GET {API_URL}/api/projects/{projectId}/mcp/sse` with
   `Authorization: Bearer ppt_…`. `McpAuthGuard` matches the token by its 14-char prefix, verifies
   it with bcrypt, stamps `lastUsedAt`, and attaches the project + owning `userId` to the request.
   The server replies with an `event: endpoint` frame carrying the session POST URL
   (`/api/projects/{projectId}/mcp/messages?sessionId=…`) and then keeps the stream open with a
   15s keepalive.
4. Every RPC is `POST`ed to that session URL; the backend acks `202` and writes the actual
   JSON-RPC response back down the SSE stream as an `event: message` frame. The bridge correlates
   responses by request `id` (30s timeout per call; 10s for the initial endpoint event).
5. `setup_project` validates a project ID by attempting exactly this handshake plus a
   `tools/list`, and only writes the config file if it succeeds. It then emits
   `notifications/tools/list_changed` so the full tool set appears without a restart.

Auth is **project-scoped**: a token grants access to one project. Comments created through MCP are
attributed to the user who issued the token.

### Session recovery

The backend keeps MCP sessions in a module-level `Map`, so a restart, redeploy, or second replica
invalidates the session the bridge is holding. Every subsequent POST then returns `404 Session not
found`. Three things keep that recoverable:

- **Automatic retry** — `sseRpcWithRetry` treats a 404 as a stale session: it resets state,
  re-runs the handshake, and replays the call once. A backend restart is invisible to the user.
- **`reset_connection`** — the manual escape hatch. Destroys the SSE request, rejects any in-flight
  RPCs, clears the session URL, then reconnects and verifies with a `tools/list`. Returns
  `session_cleared`, `reconnected`, and a `next` hint. With `unlink: true` it also deletes the
  config file, which is how you re-point a directory at a different project
  (`reset_connection { unlink: true }` → `setup_project <new id>`).
- **Single-flight connects** — `ensureSession` de-duplicates concurrent connection attempts, so
  parallel tool calls can't open two sessions and strand one of them.

Nothing here touches the API token or any server-side state: no tokens are revoked, no project data
is deleted.

---

## Tools

### Local (bridge-owned)

| Tool | Available | Description |
|---|---|---|
| `diagnostics` | always | Reports plugin version, API URL, backend reachability, auth validity, SSE state, config-file path/validity, and either the linked project ID or a `connect_url` for picking one. First stop when something breaks. |
| `reset_connection` | always | Tears down the SSE session and reconnects. `unlink: true` also deletes `.ai-project-manager.json`. |
| `read_log` | always | Returns the tail of the plugin's own log file (`lines`, default 80). |
| `setup_project` | when unlinked | Takes `projectId` (copied from the connect page, or the UUID in the web app URL `/projects/<ID>`), validates it against the backend, writes `.ai-project-manager.json`. |

Local tools are merged into every `tools/list` response, including the proxied one, so they stay
reachable when the backend is unavailable — otherwise the tools that diagnose a broken connection
would themselves disappear with it.

### Picking a project ID: the connect page

When the directory isn't linked, `diagnostics` calls the public
`GET {api_url}/api/config` endpoint ([app.controller.ts](backend/src/app.controller.ts)) to
discover where the web app lives, and returns a `connect_url` alongside the "not linked" hint:

```json
"project": {
  "hint": "Ask the user to open connect_url, copy a project ID, and paste it back. Then call setup_project with it.",
  "connect_url": "http://localhost:3000/connect",
  "connect_url_error": null
}
```

`/connect` ([connect/page.tsx](frontend/src/app/%28dashboard%29/connect/page.tsx)) is an authenticated
dashboard page listing every project the user owns or belongs to — `GET /api/projects`, which
resolves through `ProjectMember`, so shared projects appear too. Each row shows the project name,
its UUID in monospace, and a **Copy project ID** button that writes the ID to the clipboard and
flips to "Copied" for two seconds. There's a search box (matches name, description, or ID) for
long lists.

Visitors who aren't signed in are bounced to `/login?next=/connect` by the dashboard layout and
land back on the page after logging in.

`connect_url` is `null` if the backend can't be reached or predates `/api/config`; in that case
`connect_url_error` explains why and `/setup` falls back to telling the user to read the UUID out
of the web app URL.

### Proxied (backend-owned)

Defined in [mcp.service.ts](backend/src/ai/mcp/mcp.service.ts):

| Tool | Description |
|---|---|
| `get_project_info` | Project `id`, `name`, `description` — the project-context read. |
| `kanban_manage` | Single multiplexed tool; the operation is chosen by the `action` argument. |

#### `kanban_manage` actions

All actions are scoped to the linked project; board/column/task ownership is re-verified
server-side on every call.

| Action | Required args | Optional args | Returns |
|---|---|---|---|
| `list_boards` | — | — | array of boards |
| `get_board` | `boardId` | — | board + columns, each with its top-level tasks (subtask counts included) |
| `create_board` | `name` | `description` | board (3 default columns: To Do / In Progress / Done) |
| `update_board` | `boardId` | `name`, `description` | updated board |
| `delete_board` | `boardId` | — | `{ deleted: true }` — cascades to columns and tasks |
| `create_column` | `boardId`, `name` | `position` | column |
| `update_column` | `boardId`, `columnId`, `name` | — | updated column |
| `delete_column` | `boardId`, `columnId` | — | `{ deleted: true }` — cascades to its tasks |
| `create_task` | `boardId`, `columnId`, `title` | `description`, `position`, `parentTaskId` | task |
| `update_task` | `boardId`, `taskId` | `title`, `description` | updated task |
| `move_task` | `boardId`, `taskId`, `columnId`, `position` | — | updated task |
| `delete_task` | `boardId`, `taskId` | — | `{ deleted: true }` — cascades to subtasks |
| `get_task` | `boardId`, `taskId` | — | `{ task, subtasks, ancestors, comments }` |
| `create_comment` | `boardId`, `taskId`, `content` | — | comment |

**Subtasks.** Pass `parentTaskId` to `create_task` to nest the new task under an existing one
instead of placing a standalone card on the board. Nesting is **one level deep** — passing the ID
of a task that is itself a subtask is rejected. Subtasks are excluded from the column listings in
`get_board` and surfaced via `get_task`.

**Positions.** Fractional `double precision` ordering (see [kanban.md](docs/kanban.md)); omit
`position` on create to append. For `move_task`, read the board first and pick a value between
neighbours.

**Markdown.** Task descriptions and comments render in a BlockNote rich-text editor and accept
GitHub-Flavored Markdown: headings, bold/italic/strike, inline and fenced code, bullet/numbered
lists, checklists, tables, blockquotes, dividers.

---

## Commands and skills

**Slash commands** are explicit, interactive entry points:

- `/setup` — runs `diagnostics`, shows a status table, hands the user the connect link to copy a
  project ID from, then links the directory with the pasted ID. Also explains an expired token.
- `/board` — lists boards, then renders the chosen board as columns with tasks (always showing IDs).
- `/task` — picks a board, then branches into create / move / update / comment.
- `/reset` — reconnects a broken session, or (with confirmation) unlinks the directory.

**Skills** are model-invoked (`disable-model-invocation: false`), so Claude pulls them in when a
conversation drifts into project management:

- `guide` — what the plugin is, setup steps, tool inventory, troubleshooting.
- `kanban` — action tables, workflow recipes, and presentation conventions for boards.

Both command and skill prose insist on using the exact IDs returned by the API rather than
guessing them.

---

## Typical flows

**First run in a new repo**

```
/plugin install thedevelofurr@junalcantara     # then set api_url + api_token
/setup                                          # → connect link → paste project ID → setup_project
```

**Turn a piece of work into tracked tasks**

1. `get_project_info` for context, `kanban_manage/list_boards` → `get_board`.
2. `create_task` on the target column with a structured Markdown description.
3. `create_task` again with `parentTaskId` for each subtask.
4. `create_comment` as work progresses; `move_task` to shift status.

---

## Distribution

Currently local-marketplace only. The repo root holds `.claude-plugin/marketplace.json`
(marketplace `junalcantara`) pointing at `./ai-project-manager-plugin`, so installs require a
local checkout at a known path.

To ship an edit to an existing install: bump `version` in
`ai-project-manager-plugin/.claude-plugin/plugin.json`, run
`/plugin marketplace update junalcantara`, then restart Claude Code. Full publishing notes and
remaining steps live in `ai-project-manager-plugin/DEPLOYMENT.md`.

---

## Tracing and logs

The bridge writes every line it logs to **both** stderr (Claude Code's MCP log) and a file:

```
${TMPDIR}/ai-project-manager-plugin.log      # override with AIPM_LOG_FILE
```

It rotates at 2 MB (to `.log.1`) and records: startup config, every JSON-RPC message in and out
(truncated to 200 chars), each SSE connect attempt with its URL and token summary, every non-200
response **with the body**, session resets, and `whoami` results. API tokens are redacted to their
14-char prefix — the same prefix the backend indexes on, so two tokens are still tellable apart.

`read_log` returns the tail from inside a conversation, so a failure can be traced without leaving
Claude Code. `diagnostics` reports the path as `log_file`.

### Diagnosing a 401

The MCP endpoints are project-scoped, so the guard's 401 can't distinguish a revoked token from a
valid token issued for a *different* project. Two things close that gap:

- **`GET /api/mcp/whoami`** ([mcp-token.controller.ts](backend/src/ai/mcp/mcp-token.controller.ts)) —
  resolves a `ppt_` token independent of any project, returning `projectId`, `projectName`,
  `tokenName`, `createdAt`, `lastUsedAt`. The token itself is the credential, so no other auth is
  needed. `diagnostics` calls it and reports the result as `token_owner`; when it disagrees with
  the linked project, the `problem` field spells out the mismatch.
- **A specific guard message** — [mcp-auth.guard.ts](backend/src/ai/mcp/mcp-auth.guard.ts) now
  re-checks the token against all projects before failing, and says *"Token belongs to a different
  project: `<name>` (`<id>`)"* when that's what happened.

`diagnostics` also reports a `token` block — `present`, `prefix`, `length`, `format_ok`,
`looks_truncated` — which catches the config-level failures: an empty `API_TOKEN`, a literal
unsubstituted `${user_config.api_token}` (meaning the plugin's user config was never set), or a
half-pasted value.

A useful server-side check: `lastUsedAt` on a token stays `null` until the guard successfully
matches it. A freshly created token still showing `null` after a failed setup means that token was
never actually sent — the plugin is still using an older one.

---

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Only `diagnostics` and `setup_project` are listed | Directory isn't linked — run `/setup`. |
| `401 Unauthorized` / "Invalid token" | Run `diagnostics` and read `token_owner`: it says whether the token is unrecognised or belongs to another project. Note the MCP server only picks up a changed token on restart. |
| "Backend unavailable" | Backend not running, or `api_url` wrong (default is `http://localhost:3001`, production is a manual change). |
| "SSE: no endpoint event received" | The handshake reached the server but no `endpoint` frame arrived within 10s — usually a proxy buffering SSE. The backend sets `X-Accel-Buffering: no`; any intermediate proxy needs the same. |
| `SSE rpc failed: HTTP 404` | The backend forgot the session (restart/redeploy). Retried automatically; if it persists, run `reset_connection`. |
| "RPC timeout" | A call exceeded 30s, or the SSE stream dropped without the bridge noticing. Run `reset_connection`. |
| Tools stale after a plugin edit | Version bump + `marketplace update` + restart. |

Bridge logs go to stderr prefixed `[ai-pm]`, including truncated in/out JSON-RPC frames.

---

## Known gaps

Worth fixing; documented here so the drift is visible.

- **Tool-name drift.** `commands/*.md` and `skills/kanban/SKILL.md` refer to the tool as `kanban`;
  the backend exposes it as `kanban_manage`. Claude usually recovers, but the docs should match.
- **Phantom actions.** `skills/kanban/SKILL.md` lists `list_comments` and `delete_comment` — neither
  exists in `executeToolAction`. Comments are read via `get_task`.
- **Subtasks undocumented in-plugin.** `parentTaskId` is described in the backend tool schema but
  not in either skill, so the model rarely reaches for it.
- **Version literal.** `mcp-server.js` hard-codes its version in two places (`initialize` and
  `diagnostics`), so it has to be bumped in lockstep with `plugin.json` by hand.
- **Sessions are in-memory.** `McpController` keeps SSE sessions in a module-level `Map`, so a
  backend restart or a second replica invalidates live sessions. The bridge now recovers from this
  transparently, but behind a load balancer the SSE stream and the messages POST must be pinned to
  the same instance, or every call 404s no matter how often the bridge reconnects.
