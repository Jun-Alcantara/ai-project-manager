# Plugin connection: implementation plan

> **Status (2026-07-30): Phase 1 is complete and on `main`.** Plugin 0.9.0 talks
> to the account-scoped endpoint, projects are chosen by name, and the link
> lives on the server. Phase 2 (OAuth) has not started. Notes below marked
> *shipped* record what the implementation actually did where it diverged from
> the original design.

How a user goes from "installed the plugin" to "Claude is managing my board."

Today that path is: create a project-scoped token → get it into plugin config →
restart → open the web app → find the connect page → copy a UUID → paste it into
chat → linked. Six steps, two context switches, and a credential passing through
a chat transcript.

The target is two:

1. Install the plugin.
2. `/thedevelofurr:setup` → approve in the browser → pick a project by name.

```
> /thedevelofurr:setup
Connected as jun@parlon.com. You have 4 projects:
  1. Parlon API      — 3 boards, updated 2h ago
  2. Parlon Web      — 2 boards, updated yesterday
  3. Cloud Context   — 1 board
  4. Scratch         — empty
This directory is /Users/jun/parlon/api. Link it to #1?
> yes
Linked to Parlon API. 3 boards: Backlog, In Progress, Shipped.
```

No UUID, no connect page, no paste. The user picks by the only identifier they
think in — the project's name.

---

## Two independent changes

The plan separates them deliberately, because **the picker above does not
require OAuth**:

| Change | Removes | Cost |
|---|---|---|
| **Account-scoped auth + server-side links** | the UUID, the connect page, the copy-paste, the wrong-project error class | days |
| **OAuth** | the token step itself | weeks |

Phase 1 delivers five of the six steps. Phase 2 removes the last one. Ship them
in that order — Phase 1 is independently valuable and carries none of Phase 2's
security-critical surface.

---

## Current state

```
plugin (mcp-server.js, stdio)
  └── Bearer ppt_… ──► GET /api/projects/:projectId/mcp/sse   (McpAuthGuard)
                       POST …/messages?sessionId=…
```

- **Token** — `project_api_tokens`, bcrypt-hashed, scoped to one project.
  It already carries `userId`, which Phase 1 exploits.
- **Guard** — [mcp-auth.guard.ts](../backend/src/ai/mcp/mcp-auth.guard.ts)
  resolves `(projectId, tokenPrefix)`, then bcrypt-compares candidates. On
  failure it re-scans by prefix alone to produce the "token belongs to a
  different project" message. That entire fallback exists only because tokens
  are project-scoped; Phase 1 deletes it.
- **Link** — `.ai-project-manager.json` in the working directory, written by
  `setup_project`, holding a project UUID. A second source of truth that can
  disagree with the token.
- **Transport** — SSE, with sessions in an **in-memory `Map` in
  [mcp.controller.ts](../backend/src/ai/mcp/mcp.controller.ts)**. Any restart or
  second instance invalidates them; the plugin's 404-retry exists to paper over
  exactly this.
- **Tools** — `get_project_info` and `kanban_manage` server-side, plus
  `diagnostics` / `read_log` / `reset_connection` / `setup_project` local to the
  bridge.

---

## Phase 1 — account-scoped tokens and server-side links

**Goal:** one token, pasted once, then projects are chosen by name and the link
lives on the server.

### 1.1 Account-scoped tokens

New entity `user_api_tokens` (`userId`, `name`, `tokenHash`, `tokenPrefix`,
`lastUsedAt`, `createdAt`, `revokedAt`). Same `ppt_` prefix scheme and bcrypt
hashing as `project_api_tokens` — reuse the generation helper rather than
inventing a second format.

Keep `project_api_tokens` working for one release so existing installs don't
break. `McpAuthGuard` resolves either: account token → `userId`, project token →
`userId` + a pinned project. Mark project tokens deprecated in the UI and drop
them a release later.

**Files:** new `entities/user-api-token.entity.ts`; new
`ai/mcp/user-token.controller.ts` (`GET`/`POST`/`DELETE /api/mcp/tokens`);
rewrite `ai/mcp/mcp-auth.guard.ts` to resolve identity rather than a pairing;
extend `whoami` in `mcp-token.controller.ts` to report the user and their
project count.

### 1.2 Workspace links

```
workspace_links
  id, userId, projectId, workspacePath, gitRemote (nullable),
  hostLabel (nullable), createdAt, lastSeenAt
  UNIQUE (userId, workspacePath)
```

`gitRemote` is the better auto-suggest key: `~/work/api` and
`~/clients/acme/api` are both plausibly "api", but the remote is unambiguous.
Store the path too, since not every workspace is a git repo.

Several rows may point at one project — the same repo cloned to a laptop and a
server is *correct*, not a duplicate. The settings UI must render this as one
project with N paths.

**Files:** new `entities/workspace-link.entity.ts`, new
`ai/mcp/workspace-links.service.ts`.

### 1.3 Tools

*Shipped differently:* the working directory is declared **once at connect
time** (`GET /api/mcp/sse?workspace=&remote=&host=`) rather than passed as a
tool argument on every call. The bridge knows `CLAUDE_PROJECT_DIR` and reads the
git remote straight out of `.git/config`, so nothing depends on the model
remembering a path — or being able to name one it never opened. The tools below
therefore take no `workspace_path` argument.

| Tool | Available | Returns |
|---|---|---|
| `list_projects` | always | projects for the authed user, newest first, with board counts and a `suggested` flag |
| `link_project(project_id, workspace_path, git_remote?)` | always | the link; fires `tools/list_changed` |
| `current_project(workspace_path)` | always | `{linked: true, project}` or `{linked: false, hint}` — **never an error** |
| `unlink_project(workspace_path)` | when linked | clears it |
| `get_project_info`, `kanban_manage` | when linked | resolved from the link, not from the token |

`list_projects` computes `suggested` server-side by matching `git_remote` first,
then the last path segment against project names (case- and separator-
insensitive). One-word confirmation is the whole point.

**Zero projects is not an error.** A new signup gets
`{projects: [], hint: "Create your first project at <url>"}`. Rendering that as
a connection failure is the same mistake as the missing-`diagnostics` wall.

**Files:** `ai/mcp/mcp.service.ts` (tool defs + dispatch), `ai/mcp/dto/`.

### 1.4 Plugin

`setup_project` is replaced by the tool trio above. The local
`.ai-project-manager.json` is no longer written; if one exists, `current_project`
takes precedence and the bridge offers to delete the stale file.

`diagnostics` keeps its job — it's the only thing that works when nothing else
does — and gains `user` and `linked_project`. Token resolution (config → env →
file) stays exactly as shipped in 0.8.0; Phase 2 doesn't remove it either,
because non-interactive sessions still need it.

**Files:** `ai-project-manager-plugin/mcp-server.js`, `commands/setup.md`,
`skills/guide/SKILL.md`.

### 1.5 Web app

- **Settings → MCP**: account tokens (create, name, revoke, last-used), with
  project tokens shown as deprecated.
- **New: Settings → Connected directories**: every workspace link for the
  project, with host and path, and a revoke button. Note in the UI that local
  paths are stored server-side — that's a small privacy surface and users should
  see it stated.
- `/connect` stops being load-bearing. Keep it as a fallback for a while.

### 1.6 Verification — all passed 2026-07-30

Run end-to-end through the real bridge against a live backend:

- Existing project token still works, and is capped at its own project.
- Account token reaches a project it was never issued for; refused on a project
  the user isn't a member of.
- `list_projects` suggests via git remote, via directory name, and suggests
  nothing when the name is ambiguous.
- Link, then `kanban_manage` creates a board with no local config file involved.
- A fresh bridge process in the same directory is still linked.
- `tools/list_changed` reaches the client when a link lands or is removed.
- Renamed/never-linked directory → `{linked: false}` with a hint, not an error.
- Zero-project account → empty list plus a create-one hint.
- Two checkouts of one repo → two directory rows, both linked to one project.
- Revoked token reports when it was revoked; one user cannot revoke another's.

---

## Phase 2 — OAuth

**Goal:** delete the token step for interactive users.

The plugin ships a static remote server and no local process at all:

```json
{
  "mcpServers": {
    "ai-project-manager": {
      "type": "http",
      "url": "https://thedevelofurr.online/api/mcp"
    }
  }
}
```

`"type": "http"` is **required** — an entry with a `url` and no `type` is parsed
as a stdio server and skipped.

### What Claude Code gives us

Verified against [the MCP docs](https://code.claude.com/docs/en/mcp): OAuth 2.0
for HTTP servers, authorization-server discovery from a `WWW-Authenticate`
header on the 401, **dynamic client registration**, secure token storage with
automatic refresh, and the flow driven from `/mcp` or `claude mcp login <name>`.
Plugin-bundled servers "work identically to user-configured servers," so all of
this applies to ours.

### What we have to build

The backend becomes an OAuth 2.1 authorization server:

- `/.well-known/oauth-protected-resource` (RFC 9728) and authorization-server
  metadata
- `/oauth/authorize` with PKCE, reusing the existing web-app session so an
  already-logged-in user sees only a consent screen
- `/oauth/token` — code exchange, refresh, rotation
- `/oauth/register` — dynamic client registration
- a consent screen naming the client and scopes
- `401` + `WWW-Authenticate` on the MCP endpoint to trigger discovery

Also in this phase: **streamable HTTP transport** replacing the per-project SSE
endpoint, and moving session state out of that in-memory `Map` so it survives a
restart and works behind more than one instance.

### The limit worth knowing before starting

> *"In non-interactive mode there's no `/mcp` panel, so Claude Code can't run
> the OAuth flow for you."*

OAuth **relocates** the interactive step (browser instead of paste); it does not
remove it. Headless runs still need a prior `claude mcp login` or a static
`Authorization` header. **Keep the token path from Phase 1 permanently** as the
CI/SDK route.

Being signed into the web app in Chrome also does not authenticate Claude Code —
separate clients, separate credentials. What the browser session buys is that
the consent screen appears already logged in, so approval is a click. That's why
it *feels* like session inheritance without being it.

---

## Phase 3 — teams

`link_project` optionally writes a committed `.mcp.json` with the project baked
into the URL, so a teammate who clones the repo gets prompted to authenticate
and is immediately scoped to the right project. Deliberately after Phase 1
works; it must not complicate the single-user flow.

---

## Risks

| Risk | Mitigation |
|---|---|
| Writing an OAuth AS from scratch is security-critical | Phase it separately; consider delegating to an IdP rather than hand-rolling `/authorize`; get the consent + PKCE + rotation path reviewed |
| In-memory sessions break on restart / multi-instance | Fix as part of the Phase 2 transport work; today's 404-retry is a workaround, not a solution |
| Local paths stored server-side | State it in the settings UI; allow revoking a link; never log full paths |
| Migration of existing project tokens | Dual-support for one release, deprecation notice in the UI, then drop |
| `synchronize: true` in production | The new tables auto-apply on boot. Before this ships, adopt real migrations |

## Open decisions

1. **Hand-rolled OAuth AS, or an IdP?** Affects most of Phase 2's cost.
2. **Do project-scoped tokens survive?** They're a reasonable CI primitive even
   after account tokens exist.
3. **Should `link_project` ever auto-link** on an unambiguous single match, or
   always confirm? Confirming is safer; auto-linking is the better demo.
