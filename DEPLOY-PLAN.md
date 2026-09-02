# Deploy plan — Render ✅ COMPLETE

Live at **https://aijoe.onrender.com**, API at **https://aijoe-api.onrender.com**.

Target: backend (Nest) + frontend (Next) + Postgres on Render, uploads on S3,
AI agents running in-process via the Anthropic SDK.

Four Render resources: backend web service (with a persistent disk), frontend
web service, Postgres, and nothing else. S3 lives outside Render.

---

## Phase 1 — Repo hygiene ✅ DONE (commit `37176fce`)

- Untracked `backend/node_modules` (37,192 files, ~3.6M lines) and
  `.playwright-mcp/` (6 files). Working tree untouched — `--cached` only.
- Rewrote the root `.gitignore`. The cause of the leak was `./backend/node_modules`;
  a leading `./` is not valid gitignore syntax, so the rule matched nothing.
- History **not** rewritten. The blobs stay in `.git` (59 MB, tolerable) rather
  than forcing a force-push and a re-clone everywhere.
- Correction to the earlier draft of this plan: `backend/dist` was never
  tracked. The 14,043 "dist" files were `dist/` directories *inside*
  `node_modules`, so they're covered by the same removal.

### 1.4 Rotate leaked credentials — OUTSTANDING, needs you

`backend/.env` was committed in `ffe403e0` and removed in `99994c31`. It is not
tracked now, but the values are still readable in history and history is not
being rewritten. These were real, not placeholders, and must be rotated before
the repo is exposed any further:

- `DEEPSEEK_API_KEY` (`sk-5e8…`) — revoke in the DeepSeek console
- `SLACK_CLIENT_SECRET` (`6613a6…`) — regenerate in the Slack app config
- `SLACK_SIGNING_SECRET` (`cb9a97…`) — regenerate in the Slack app config
- `DB_PASSWORD` — a local dev password, harmless, ignore

`JWT_SECRET`, `ENCRYPTION_KEY`, and the `GITHUB_*` values in that file were
still `your-…` placeholders, so nothing to rotate there.

Rotating is enough here — the repo is private. The DeepSeek key is still the
one in use, so that rotation matters most. If the repo is ever made public,
scrub history first.

---

## Phase 2 — Code changes for production ✅ DONE (uncommitted)

All seven items are in the working tree. `npm run build` passes in both apps.

### 2.1 CLI agent runners removed ✅

Deleted `opencode-runner.ts`, `claude-code-runner.ts`, `engine/opencode.engine.ts`
and `tools/explore-codebase.tool.ts`; dropped the two SSE endpoints and their
service methods, the `@opencode-ai/sdk` dependency, the `opencode` and
`claude_code` module keys, and the two frontend pages behind them.

`explore_codebase` turned out to be already unwired — `PLAN-remove-explore-codebase.md`
had been applied except for deleting the file.

The `agent_connection` module is deliberately kept: that is a person pointing
their own Claude Code at the project over MCP, which is a different feature from
the server running a CLI.

**Data note:** existing `roles.permissions` rows still contain `opencode` /
`claude_code` keys. `isModuleKey` filters unknown keys, so they are inert. No
migration.

### 2.2 Engine config made vendor-explicit ✅

**DeepSeek stays the provider.** The Anthropic SDK is the client; DeepSeek's
Anthropic-compatible endpoint is the server. What changed is that the vendor is
now stated in configuration instead of hidden in a code default.

- `getApiKey()` reads `ANTHROPIC_API_KEY`, falling back to `DEEPSEEK_API_KEY`.
  One name for "the key for whatever endpoint we point at", with the old name
  still honoured so existing `.env` files keep working.
- `ANTHROPIC_BASE_URL` no longer defaults to DeepSeek **in code**. It is set
  explicitly to `https://api.deepseek.com/anthropic` in `render.yaml` and
  `.env.example`. The old fallback meant a deploy that set only the key would
  silently ship it to whichever vendor was hardcoded.
- `AI_MODEL` stays `deepseek-v4-pro`.
- The dead `deepseekApiKey` / `deepseekModel` fields are gone from
  `ToolExecutionContext` and the engine — they only ever fed `explore_codebase`.

Switching to Anthropic later is two env vars: an `sk-ant-…` key and dropping
`ANTHROPIC_BASE_URL`. No code change.

### 2.3 Uploads on S3 ✅

`UploadsService` writes to S3 when `S3_BUCKET` is set and to disk when it is
not, so local dev needs no AWS. The static `/uploads` mount is gone from
`main.ts`.

The stored URL stays permanent (`/api/uploads/<key>`) and the API 302s to a
freshly signed 15-minute URL per request. A presigned URL could not be stored:
attachment URLs are written into task descriptions and outlive any signature.
A `LegacyUploadsController` keeps pre-existing `/uploads/<key>` URLs resolving.

### 2.4 Migrations replace `DB_SYNCHRONIZE` ✅

Added `src/data-source.ts`, `src/migrations/`, and `typeorm` / `migration:*`
npm scripts. `synchronize` now defaults **off**; `migrationsRun` defaults on, so
Render applies migrations at boot with no pre-deploy command. Also added an
optional `DB_SSL` for external connection strings.

The baseline `1786758316220-InitSchema` was generated against a scratch
database so it contains the whole schema, then verified by running both
migrations against an empty database: 24 tables, clean.

### 2.5 pgvector ✅

`1755000000000-EnablePgvector` runs first and does `CREATE EXTENSION IF NOT
EXISTS vector`. It has to precede the schema — `task_embedding_chunks.embedding`
is a `vector` column and the type does not exist without it.

### 2.6 Shallow clones and eviction ✅

`git clone` now takes `--depth 1 --single-branch` (`CLONE_DEPTH=0` for full
history). Safe because `checkoutTaskBranch` already fetches branches with its
own `--depth 1` refspec rather than relying on the clone's refs.

`evictStaleWorkspaces()` runs before each clone: drops workspaces idle beyond
`WORKSPACE_RETENTION_DAYS` (14), then oldest-first until the base directory is
under `WORKSPACE_MAX_GB` (8). Never touches a running session, never fails the
clone that triggered it.

### 2.7 SSE heartbeat ✅ — already present

All eight SSE endpoints already write `: keepalive` on a 15s interval, well
inside Render's ~100s idle cut-off. No change needed.

---

## Phase 3 — Update `render.yaml` ✅ DONE

| Field | Was | Now |
|---|---|---|
| backend `plan` | `starter` | `starter` — kept small on purpose, see below |
| database `plan` | `basic-256mb` | `basic-256mb` — same |
| disk `sizeGB` | 5 | 10 |
| `DB_SYNCHRONIZE` | `"true"` | `"false"` |
| `UPLOADS_DIR` | `/data/uploads` | removed — S3 now |
| `DEEPSEEK_API_KEY` | `sync: false` | `ANTHROPIC_API_KEY` (`sync: false`), still your DeepSeek key |
| `ANTHROPIC_BASE_URL` | `sync: false` | pinned to `https://api.deepseek.com/anthropic` |
| `AI_MODEL` | `sync: false` | pinned to `deepseek-v4-pro` |

Added: `region: oregon` on all three resources, `DB_MIGRATIONS_RUN`, `DB_SSL`,
`WORKSPACE_MAX_GB`, `WORKSPACE_RETENTION_DAYS`, `PUBLIC_API_URL`, `S3_BUCKET`,
`S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.

35 backend env vars, 17 of them prompted on first deploy. YAML parses.

**Starting small on purpose.** Backend on `starter` (512 MB) and Postgres on
`basic-256mb`, to prove the deploy out before paying for it. Roughly $16/mo of
Render instead of $57.

Both are raise-only in practice — Render Postgres plans can be upgraded but not
downgraded — so this is the safe direction to start from. What to watch:

- **Backend OOM.** A `git clone` plus an agent tool-loop in 512 MB is the
  likely failure. The symptom is the instance restarting mid-clone or mid-chat
  rather than returning a clean error. Fix is `plan: standard`.
- **Postgres.** 256 MB gets tight once pgvector runs HNSW lookups alongside
  ordinary queries. Symptom is search and writes crawling. Fix is `basic-1gb`.

The disk stays at 10 GB — disks can grow but never shrink, and it's ~$2.50/mo.

**Region: `singapore`.** Users are in Australia, and Render has no Australia
region — the five are oregon, ohio, virginia, frankfurt, singapore. Sydney to
Singapore is roughly 90-120ms against 180-200ms to Oregon.

All three resources must sit in the same region: the backend reaches Postgres
over Render's private network and that does not span regions. Change them
together or not at all.

**`PUBLIC_API_URL` is the one to get right the first time.** It is baked into
attachment URLs, which are stored inside task descriptions. Changing it later
orphans every attachment uploaded before the change.

`healthCheckPath: /` is correct — `AppController.getHello()`
(`backend/src/app.controller.ts:21`) is an unauthenticated `GET /`.

---

## Phase 4 — Get it onto GitHub ✅ DONE

1. ✅ Phase 1 committed as `37176fce`.
2. ✅ Phases 2 and 3 committed as `8eb518e6` — deliberately mixed with the
   uncommitted multi-provider git-accounts work, which shared five files.
3. ✅ Merged. `origin/main` already carried a `chore(deploy): containerize...`
   commit made in a separate worktree, which had committed the Dockerfiles and
   render.yaml that this branch also added. That produced add/add conflicts on
   `backend/Dockerfile` and `render.yaml`; both resolved in favour of this
   branch, whose versions are a superset. The only env vars dropped relative to
   main were `DEEPSEEK_API_KEY` (renamed to `ANTHROPIC_API_KEY`) and
   `UPLOADS_DIR` (S3 now) — both deliberate.
4. ✅ Pushed to `git@github.com:Jun-Alcantara/ai-project-manager.git`.
   `main` is at `00da82c9`. Both apps build at that commit.

**Render should track `main`.**

---

## Phase 5 — AWS setup (before touching Render)

### 5.1 Bucket

✅ Created: **`apm-attachments-prod`** in **ap-southeast-1 (Singapore)**,
global namespace, matching the Render region. Both values are pinned in
`render.yaml`, so only the IAM key pair is prompted for at deploy time.

Defaults are correct for everything else:

- **Block all public access: ON.** The bucket is private. The API signs a
  15-minute URL per request; objects are never publicly readable.
- **Versioning: off.** Attachments are write-once under a UUID key, never
  overwritten, so versioning only adds cost.
- **Encryption: SSE-S3**, the default. Nothing here needs KMS.

### 5.2 CORS — not needed

Earlier drafts of this plan said to add one. That was wrong for how the code
actually works.

The browser never talks to S3 directly. Uploads go browser → API → S3 as a
server-side `PutObject`. Downloads are a `<img>`/`<video>` tag pointed at
`/api/uploads/<key>`, which 302s to a signed URL — and tag-driven loads are not
subject to CORS.

Add a GET-only rule later if the frontend ever `fetch()`es an attachment URL
instead of rendering it in a tag.

### 5.3 IAM user

Create a user with **no console access**, programmatic keys only, and attach
this inline policy. Substitute the real bucket name in both places.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AttachmentObjectAccess",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject"],
      "Resource": "arn:aws:s3:::YOUR-BUCKET-NAME/uploads/*"
    }
  ]
}
```

Deliberately narrow:

- Scoped to `uploads/*`, the only prefix `UploadsService.objectKey()` writes.
- No `s3:ListBucket` — the code never enumerates, and without it a leaked key
  cannot even discover what exists.
- No `s3:DeleteObject` — nothing deletes attachments yet. Add it when that
  ships, not before.

Save the access key pair straight into Render in Phase 6. Do not paste it into
a chat, a ticket, or this file.

---

## Phase 6 — Render ✅ DONE — live at https://aijoe.onrender.com

### 6.1 Connect GitHub

Dashboard → authorize the Render GitHub App and grant it access to the
`ai-project-manager` repo specifically, not all repos.

### 6.2 Deploy the blueprint

**New → Blueprint**, point at the repo, pick the `main` branch. Render reads
`render.yaml` and proposes: `aijoe-postgres`, `aijoe-api` (with disk), and
`aijoe`.

It will prompt for every `sync: false` var. Have these ready:

- `ANTHROPIC_API_KEY` — your **DeepSeek** key (base URL and model are already
  pinned in the blueprint, so they are not prompted for)
- `ENCRYPTION_KEY` — **exactly 32 characters**; `generateValue` produces a
  longer string, so set this by hand
- `EMBEDDING_API_KEY` — a Gemini key (`AIza…`). This drives kanban semantic
  search only; the chat agents use the DeepSeek key above. An OpenAI `sk-…`
  key works too, but then `EMBEDDING_MODEL` must change to
  `text-embedding-3-small`
- `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (bucket and region are pinned
  in the blueprint)
- GitHub OAuth: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_CALLBACK_URL`
- `FRONTEND_URL`, `PUBLIC_API_URL`, `GITHUB_CALLBACK_URL` — these need URLs
  that do not exist yet. Put the expected values in (see 6.4) and correct them
  after the first deploy if Render assigns different hostnames.

### 6.3 pgvector — automatic, but check the logs

No manual step. `1755000000000-EnablePgvector` runs `CREATE EXTENSION IF NOT
EXISTS vector` as the first migration on the backend's first boot, before the
schema migration that needs the `vector` type.

The app's user owns its Render database, so this should succeed. If the first
deploy's logs show `permission denied to create extension "vector"`, boot fails
outright — connect with the external connection string from the database's
dashboard page, run the statement by hand, and redeploy.

### 6.4 The URLs

Both services need each other's hostname, and neither exists until the
blueprint is created. But Render derives the hostname from the service name and
prompts for **all eleven** `sync: false` values up front — the frontend's
`NEXT_PUBLIC_API_URL` included — so filling in the predicted URLs at creation
time means the first build is already correct. No second pass, no rebuild.

Predicted:

- frontend: `https://aijoe.onrender.com`
- API: `https://aijoe-api.onrender.com`

After creation, confirm both on the service pages. `.onrender.com` names are
globally unique across all Render users, so `aijoe` may be taken; Render says
so at creation. If a name has to change, change it **before** the first deploy
— renaming afterwards destroys and recreates the service.

If the hostnames differ from the prediction, correct these four and redeploy:

| Service | Variable | Value |
|---|---|---|
| aijoe-api | `FRONTEND_URL` | frontend URL |
| aijoe-api | `PUBLIC_API_URL` | API URL |
| aijoe-api | `GITHUB_CALLBACK_URL` | API URL + `/api/auth/github/callback` |
| aijoe | `NEXT_PUBLIC_API_URL` | API URL |

All four need the scheme. Render's `fromService property: host` returns a bare
hostname, which is why none are wired automatically.

Two behave differently from ordinary env vars:

- `NEXT_PUBLIC_API_URL` is inlined into the client bundle at build time, so
  changing it needs a **full redeploy**, not a restart. Unset, the app silently
  falls back to `http://localhost:3001` (`frontend/src/lib/api.ts:1`) rather
  than failing loudly.
- `PUBLIC_API_URL` is baked into attachment URLs stored inside task
  descriptions. Changing it later orphans every attachment uploaded before the
  change.

### 6.6 Claim Super Admin

`SUPER_ADMIN_EMAIL` does not create an account — `RolesService.seedSystemRoles()`
(`backend/src/roles/roles.service.ts:97`) promotes an account that already
exists. On a fresh database the first boot logs `No account found for … —
Super Admin is unassigned until that user registers.`, which is expected.

1. Register at the frontend with `junalcantara.dev@gmail.com`. Lands on Developer.
2. Restart `aijoe-api` — the promotion only runs in `onModuleInit`.
3. Log out, log back in.

### 6.5 Update OAuth callbacks

- GitHub OAuth app → callback `https://aijoe-api.onrender.com/api/auth/github/callback`,
  and set `GITHUB_CALLBACK_URL` to match.
- Slack app → see Phase 9.

---

## Phase 8 — Migrate the Linode data ✅ DONE

Users, roles, projects, kanban, repositories and the git account moved off the
old Linode host. Scripts and the full account are in
`backend/scripts/linode-migration/`.

Left behind on purpose: chat sessions and messages, tool calls, the Slack
workspace, device authorizations.

Consequences worth remembering:

- **Logins use the Linode passwords.** The migration keeps the source's user
  rows, ids included; keeping the freshly-registered Render row instead would
  have orphaned everything pointing at the old user id.
- **`ENCRYPTION_KEY` on Render must stay the Linode value** for as long as the
  migrated git tokens matter. Rotating it silently breaks every stored
  credential — decryption throws on the auth tag.
- Attachment URLs inside migrated tickets were checked: the three `/uploads/`
  references are prose in descriptions, not live attachments. Nothing orphaned.

---

## Phase 7 — Verify

- [ ] `GET /` on the backend returns 200 (the health check is green)
- [ ] Frontend loads and can log in — proves CORS + `NEXT_PUBLIC_API_URL`
- [ ] Create a project and clone a repo — proves the disk, `git`, and creds
- [ ] Upload an attachment and reload it — proves S3 + presigned URLs
- [ ] Run an agent chat turn — proves `ANTHROPIC_API_KEY` and tool sandboxing
- [ ] Let one agent turn run past 100s — proves the SSE heartbeat
- [ ] Embed a ticket and search it — proves pgvector
- [ ] Redeploy the backend and confirm a cloned workspace survived — proves the
      disk is actually mounted at `/data`

---

## Known limits of this setup

- The disk pins the backend to **one instance** and rules out zero-downtime
  deploys — Render stops the old instance before starting the new one. Accepted
  deliberately: agent runs stream SSE from the process that spawns them, so
  splitting out a worker means adding a queue and a stream relay. Not worth it
  yet.
- A browser disconnect mid-agent-run kills the run. That's the thing a worker
  would fix.
- Costs roughly $16/mo of Render on the starter/basic-256mb plans, plus
  DeepSeek API usage, which will dominate. Set a spend limit on the key.

---

## Phase 9 — Slack

`SLACK_REDIRECT_URI` is pinned in `render.yaml` rather than prompted. The
fallback in `slack.service.ts:436` builds the callback from `FRONTEND_URL`,
which points at the Next app, while the route actually lives on the API
(`slack-oauth.controller.ts:9`). Unset, OAuth lands on a 404.

### Slack app configuration

At https://api.slack.com/apps, on the app used for this project:

| Section | Value |
|---|---|
| OAuth & Permissions → Redirect URLs | `https://aijoe-api.onrender.com/api/slack/oauth/callback` |
| Event Subscriptions → Request URL | `https://aijoe-api.onrender.com/api/slack/events` |
| Slash Commands → Request URL | `https://aijoe-api.onrender.com/api/slack/commands` |

Bot scopes, as requested by `getAuthorizationUrl()`: `app_mentions:read`,
`chat:write`, `channels:history`, `channels:read`, `team:read`, `users:read`.

Event subscription: `app_mention`.

### Render environment

Set on `aijoe-api`: `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`,
`SLACK_SIGNING_SECRET`. All three from Basic Information → App Credentials.

### Connecting a workspace

Per project, through the app's Slack settings page — that runs the OAuth flow
and stores an encrypted bot token in `slack_workspaces`.

The Linode row was **not** migrated. It could be, now that `ENCRYPTION_KEY`
matches: the table's columns are identical between the two schemas. Re-running
OAuth is cleaner though, and gets a token with the current scope list.

### Event URL verification

Slack POSTs a `url_verification` challenge when the Request URL is saved, and
expects the echoed `challenge` within 3 seconds. On a starter instance that has
idled, the first request can be slow — if verification fails, hit the API once
in a browser to wake it, then retry immediately.
