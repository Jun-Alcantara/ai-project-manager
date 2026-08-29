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
                                       workspace path + git remote          McpAccountController
                                       declared at connect time             McpService
                                       (no local state)                     WorkspaceLinksService
                                                                            workspace_links table
```

Three moving parts:

1. **Plugin package** (`ai-project-manager-plugin/`) — plugin manifest, four slash commands,
   two skills, and a Node MCP bridge.
2. **MCP bridge** (`mcp-server.js`) — speaks MCP over stdio to Claude Code and proxies everything
   to the backend over MCP/SSE. It owns three *local* tools (`diagnostics`, `read_log`,
   `reset_connection`) that keep working when the backend doesn't.
3. **Backend MCP endpoint** (`backend/src/ai/mcp/`) — an SSE MCP server scoped to a *user*,
   authenticated with an account API token. Which project a call acts on is resolved from the
   workspace link, not from the URL.

The bridge is deliberately thin: the tool catalogue (`tools/list`) and all tool execution are
proxied to the backend, so adding a tool server-side makes it available to the plugin without a
plugin release.

**Since 0.9.0 there is no local link file.** The binding between a directory and a project lives
in `workspace_links`, keyed on `(userId, workspacePath)`. That is what makes the link survive a
reinstall, keeps it from disagreeing with the token, and lets the web app show which directories a
project is connected to.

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

### Config

The only thing a user supplies is a token. The backend URL is not user config — the plugin ships
knowing where its own service lives (`DEFAULT_API_URL` in `mcp-server.js`), the way any other app
does.

| Input | Where | Notes |
|---|---|---|
| `api_token` | `userConfig`, marked `sensitive` | Account token (`ppt_…`) from the web app: **Settings → MCP → Create Token**. Optional in the manifest *on purpose* — see below. |
| `AIPM_API_TOKEN` | env var | For CI, containers, per-shell tokens. |
| `~/.ai-project-manager/token` | file, `chmod 600` | For the desktop app and any host without an interactive `/plugin` dialog. |
| `AIPM_API_URL` | env var | Local backends and self-hosting. |

`resolveToken()` checks those three token sources in that order and reports the winner as
`token.source` in `diagnostics`, never the value. **`api_token` is deliberately not `required`:**
when it was, Claude Code refused to start the MCP server until it was set, so a first-time user got
no tools at all — including `diagnostics`, the tool that would have explained the problem.

`.mcp.json` passes `API_TOKEN` and `PROJECT_DIR` = `${CLAUDE_PROJECT_DIR}` to the bridge.

### Account tokens vs project tokens

`user_api_tokens` identifies a user; `project_api_tokens` pins to one project and is **deprecated**.
Both use the `ppt_` prefix and bcrypt hashing, and `TokenService.resolve()` is the single place that
turns a raw token into an identity. Project tokens still authenticate, capped at the project they
were issued for — `whoami` reports `scope: "project"` and says so.

---

## Connection and auth flow

1. Claude Code launches `mcp-server.js` with `API_TOKEN` and `PROJECT_DIR`.
2. SSE handshake: `GET {API_URL}/api/mcp/sse?workspace=…&remote=…&host=…` with
   `Authorization: Bearer ppt_…`. The bridge reads the remote out of `PROJECT_DIR/.git/config`
   itself — no shelling out to git, no dependency on it being installed.
3. `McpAuthGuard` resolves the token to a user via `TokenService`, stamps `lastUsedAt`, and
   attaches `userId` (plus `tokenProjectId` for a legacy token). The server replies with an
   `event: endpoint` frame carrying the session POST URL (`/api/mcp/messages?sessionId=…`) and
   keeps the stream open with a 15s keepalive.
4. Every RPC is `POST`ed to that session URL; the backend acks `202` and writes the JSON-RPC
   response back down the SSE stream as an `event: message` frame. The bridge correlates responses
   by request `id` (30s timeout per call; 10s for the initial endpoint event).
5. `tools/list` is answered by the backend: the linking tools are always present, and the project
   tools appear only once `workspacePath` resolves to a project. Linking or unlinking makes the
   server emit `notifications/tools/list_changed`, which the bridge forwards, so the kanban tools
   materialise without a restart.

**The workspace is declared once, at connect time, rather than passed per call.** The plan
originally had the model send the cwd as a tool argument; fixing it to the session means the model
cannot misremember a path or aim a tool at a directory the user never opened.

Auth is **account-scoped**: a token reaches every project its owner is a member of, and membership
is re-checked per request. Comments created through MCP are attributed to the token's owner.

### Session recovery

The backend keeps MCP sessions in a module-level `Map`, so a restart, redeploy, or second replica
invalidates the session the bridge is holding. Every subsequent POST then returns `404 Session not
found`. Three things keep that recoverable:

- **Automatic retry** — `sseRpcWithRetry` treats a 404 as a stale session: it resets state,
  re-runs the handshake, and replays the call once. A backend restart is invisible to the user.
- **`reset_connection`** — the manual escape hatch. Destroys the SSE request, rejects any in-flight
  RPCs, clears the session URL, then reconnects and reports what the directory resolves to. It does
  **not** change the link: re-pointing a directory is `unlink_project` → `link_project`, which are
  server-side operations and unaffected by the transport.
- **Single-flight connects** — `ensureSession` de-duplicates concurrent connection attempts, so
  parallel tool calls can't open two sessions and strand one of them.

Nothing here touches the API token or any server-side state: no tokens are revoked, no project data
is deleted.

---

## Tools

### Local (bridge-owned)

| Tool | Available | Description |
|---|---|---|
| `diagnostics` | always | Plugin version, API URL and where it came from, backend reachability, auth validity, SSE state, the workspace path and git remote being reported, token summary (`source`, prefix, length — never the value), what the directory is linked to, and any leftover pre-0.9.0 config file. First stop when something breaks. |
| `reset_connection` | always | Tears down the SSE session and reconnects. Does not touch the link. |
| `read_log` | always | Returns the tail of the plugin's own log file (`lines`, default 80). |

Local tools are merged into every `tools/list` response, including the proxied one, so they stay
reachable when the backend is unavailable — otherwise the tools that diagnose a broken connection
would themselves disappear with it.

### Picking a project: the suggestion

No UUID is copied anywhere. `list_projects` returns the user's projects, newest first, with board
counts, and flags **at most one** as `suggested` with a `suggestedReason`:

| Reason | Signal |
|---|---|
| `git-remote` | Another workspace with the same normalised remote is already linked to it — evidence, not inference. Failing that, the remote's `owner/repo` matches the project's name. |
| `directory-name` | The path's last two segments match the project's name (`~/parlon/api` → "Parlon API"). |
| `only-project` | There is exactly one project, so there is nothing to get wrong. |

Matching is punctuation- and case-insensitive (`slug()`), and a candidate that matches two projects
suggests **nothing** — a wrong default is worse than none, because the user stops reading and says
yes. Comparing the last two segments rather than just the basename is what makes `~/parlon/api`
find "Parlon API" instead of looking for a project literally called "api".

`/connect` still exists and `diagnostics` links to it when unlinked, but it is no longer load-bearing:
it was the copy-a-UUID page, and the picker replaced it.

### Proxied (backend-owned)

Defined in [mcp.service.ts](backend/src/ai/mcp/mcp.service.ts):

| Tool | Available | Description |
|---|---|---|
| `list_projects` | always | Projects this account can reach, with board counts and at most one `suggested`. An empty list means the account has no projects — a `hint`, not an error. |
| `link_project` | always | Binds this directory to `project_id`. Relinking replaces the previous link, so a wrong choice needs no unlink first. |
| `current_project` | always | `{linked: true, project}` or `{linked: false, hint}`. Never an error — unlinked, moved, renamed, and deleted are ordinary states. |
| `unlink_project` | when linked | Forgets the link. Touches nothing else. |
| `get_project_info` | when linked | Project `id`, `name`, `description`. |
| `kanban_manage` | when linked | Single multiplexed tool; the operation is chosen by the `action` argument. |

A legacy project-scoped token is capped here: `list_projects` returns only its project, and
`link_project` refuses any other.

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
| `create_task` | `boardId`, `columnId`, `title` | `description`, `position`, `parentTaskId`, `epicName` | task |
| `update_task` | `boardId`, `taskId` | `title`, `description`, `epicName` | updated task |
| `move_task` | `boardId`, `taskId`, `columnId`, `position` | — | updated task |
| `delete_task` | `boardId`, `taskId` | — | `{ deleted: true }` — cascades to subtasks |
| `get_task` | `boardId`, `taskId` | — | `{ task, subtasks, ancestors, comments }` |
| `create_comment` | `boardId`, `taskId`, `content` | — | comment |
| `list_epics` | — | — | array of epics, each with `taskCount` |
| `create_epic` | `name` | `color`, `description` | epic — the existing one if the name is already taken |

> This table lags the tool schema (noted 2026-08-25): `reference`,
> `technicalNotes`, `branch` and `blockedByReference` are accepted on the task
> actions and are missing above. `backend/src/ai/mcp/mcp.service.ts` is the
> source of truth.

**Epics.** An epic is a body of work larger than one card, belonging to the project rather than
a board — so one epic gathers tasks from every board, and it is never a card itself. File a task
with `epicName` (matched without regard to case) on `create_task` or `update_task`; an empty
string takes it back out, and a name that matches nothing is rejected with the list of epics that
do exist. `create_epic` is idempotent by name, so an agent running the same instruction twice
does not leave two.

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

- `/setup` — checks `current_project`; if unlinked, calls `list_projects` and offers the suggested
  project as a yes/no. Opens with a "no tools at all" branch, because a first-time user with no
  token has no `diagnostics` to run and the command's own first instruction would otherwise be
  unexecutable. States that `/plugin` needs a TTY, and that only the project ID — never the token —
  may be pasted into chat.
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
/plugin marketplace add Jun-Alcantara/cloud-context
/plugin install thedevelofurr@junalcantara      # then set the account token, restart
/thedevelofurr:setup                            # → "Link this directory to Parlon API?" → yes
```

**Turn a piece of work into tracked tasks**

1. `get_project_info` for context, `kanban_manage/list_boards` → `get_board`.
2. `create_task` on the target column with a structured Markdown description.
3. `create_task` again with `parentTaskId` for each subtask.
4. `create_comment` as work progresses; `move_task` to shift status.

---

## Distribution

Published from the public repo
[`Jun-Alcantara/cloud-context`](https://github.com/Jun-Alcantara/cloud-context), whose root **is**
`ai-project-manager-plugin/` — the same files, connected by `git subtree`, not a copy. The
directory carries its own `.claude-plugin/marketplace.json` (`"source": "./"`) so it stands alone
once published.

```
git remote add cloud-context git@github.com:Jun-Alcantara/cloud-context.git   # once per clone
git subtree push --prefix=ai-project-manager-plugin cloud-context main         # to ship
```

This replaced a copy-the-directory-into-a-scratch-clone routine that silently let the two sides
drift — `commands/specify.md` and `DEPLOYMENT.md` had each diverged by 2026-07-31, and the
published `README.md` and `marketplace.json` did not exist in the monorepo at all. With a subtree
there is only one set of files, so drift is not representable.

To ship an edit: bump `version` in `ai-project-manager-plugin/.claude-plugin/plugin.json` (and the
two hard-coded literals in `mcp-server.js`), commit to `main`, `subtree push`, then
`/plugin marketplace update junalcantara` and restart Claude Code. Full notes in
`ai-project-manager-plugin/DEPLOYMENT.md`.

### Local development install

A second marketplace at the **monorepo root** (`.claude-plugin/marketplace.json`, source
`./ai-project-manager-plugin`) installs the working tree directly, so plugin edits can be tested
before they are published:

```
/plugin marketplace add /home/jun/projects/ai-project-manager
/plugin install thedevelofurr@junalcantara
```

After editing anything under `ai-project-manager-plugin/`: bump `version`, then
`/plugin marketplace update junalcantara`, then restart Claude Code — the version bump is what the
update checks, so an edit without one appears to do nothing.

Both marketplaces are named `junalcantara`, so a single machine must add either the local one or
`cloud-context`, never both.

**The plugin and backend version together.** 0.9.0 speaks only to `/api/mcp/sse`, so it requires a
backend with the account-scoped endpoint.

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

Account tokens removed the most common cause of a confusing 401 — a valid token issued for another
project. What remains is distinguishing revoked, mistyped, and not-a-member:

- **`GET /api/mcp/whoami`** ([mcp-token.controller.ts](backend/src/ai/mcp/mcp-token.controller.ts)) —
  resolves a `ppt_` token and returns `scope` (`user` or `project`), `email`, `projectCount`,
  `tokenName`, `createdAt`, `lastUsedAt`. The token is itself the credential, so no other auth is
  needed. `diagnostics` reports the result as `token_owner`, and `problem` names whichever thing is
  blocking: no token, a rejected token, or a project-scoped token that can only reach one project.
- **Distinct guard messages** — [mcp-auth.guard.ts](backend/src/ai/mcp/mcp-auth.guard.ts) reports a
  revoked token *with the date it was revoked*, a legacy token aimed at the wrong project *with the
  real owner's name*, and "project not found, or this token's account is not a member of it" —
  deliberately one message, so it doesn't leak which projects exist.

`diagnostics` also reports a `token` block — `source`, `present`, `prefix`, `length`, `format_ok`,
`looks_truncated` — which catches the config-level failures: no token anywhere, a literal
unsubstituted `${user_config.api_token}`, or a half-pasted value. `source` tells you *which* of the
three routes supplied it, which matters when a stale token file silently outranks what you just
typed into `/plugin`.

A useful server-side check: `lastUsedAt` on a token stays `null` until the guard successfully
matches it. A freshly created token still showing `null` after a failed setup means that token was
never actually sent — the plugin is still using an older one.

---

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| **No tools at all** | The MCP server isn't running — almost always no token. Set one via `/plugin` or `~/.ai-project-manager/token` and restart. Don't reconstruct state from the plugin cache; there is nothing to find there. |
| Only the linking + local tools are listed | Directory isn't linked — run `/thedevelofurr:setup`. Expected, not a fault. |
| `401 Unauthorized` / "Invalid token" | Run `diagnostics` and read `token` and `token_owner`. Note the MCP server only picks up a changed token on restart, and `token.source` shows which route supplied it. |
| "Backend unavailable" | Backend not running, or `AIPM_API_URL` points somewhere else — `diagnostics` reports `api_url_source`. |
| A stale `.ai-project-manager.json` | Pre-0.9.0 leftover. Ignored; `diagnostics` reports it as `stale_local_config`. Delete it. |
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
- **Sessions are in-memory.** Both `McpController` and `McpAccountController` keep SSE sessions in a
  `Map`, so a backend restart or a second replica invalidates live sessions. The bridge recovers
  transparently, but behind a load balancer the SSE stream and the messages POST must be pinned to
  the same instance, or every call 404s no matter how often the bridge reconnects. Queued for the
  phase 2 transport work — see [plugin-connection-next-steps.md](./plugin-connection-next-steps.md).
- **Schema is applied by `synchronize: true`.** `user_api_tokens` and `workspace_links` were created
  that way. Migrations should land before the OAuth tables.
- **Moving a directory silently breaks the link.** It's keyed on the path, so a rename produces
  `{linked: false}` and setup has to run again. Matching on the git remote as a fallback would fix
  it — the data is already stored.
