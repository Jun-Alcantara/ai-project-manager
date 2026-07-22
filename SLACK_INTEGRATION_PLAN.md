# Slack Integration Plan

## Current State

- **Backend:** NestJS 11, TypeORM, PostgreSQL, JWT auth
- **AI:** DeepSeek-backed AI engine with agents, streaming chat, tools
- **Slack:** Full integration exists — OAuth 2.0, `app_mention` + `message` event handling, `assistant.threads.setStatus` thinking indicator, session persistence, session auto-expiry, chat UI badges, `/aijoe endconversation` slash command, `slack_fetch_history` AI tool.

---

## Phase 1: Slack App Setup  ✅ DONE

### 1.1 Slack App Configuration
- Slack app created at https://api.slack.com/settings
- **Bot Token Scopes:** `app_mentions:read`, `chat:write`, `channels:history`, `channels:read`, `team:read`, `users:read`
- **Event Subscriptions:** `app_mention` + `message.channels` subscribed
- **Request URL:** ngrok tunnel → `{BACKEND_URL}/api/slack/events`
- **Redirect URL (OAuth):** `{ngrok_url}/api/slack/oauth/callback`

### 1.2 Environment Variables (`backend/.env`)
```env
SLACK_CLIENT_ID=          # Set (real value)
SLACK_CLIENT_SECRET=      # Set (real value)
SLACK_SIGNING_SECRET=     # Set (real value)
SLACK_REDIRECT_URI=       # Set (ngrok URL)
```

---

## Phase 2: Backend — `slack/` Module  ✅ DONE

### 2.1 Module Structure
```
backend/src/slack/
├── slack.module.ts                   # Imports TypeORM, AuthModule, AiModule, JwtModule
├── slack.controller.ts               # POST /api/slack/events (guarded by SlackSigningGuard)
├── slack-oauth.controller.ts         # GET /api/slack/oauth/callback
├── slack-project.controller.ts       # GET/DELETE /api/projects/:projectId/slack/...
├── slack.service.ts                  # Event processing, OAuth, AI dispatch, setStatus indicator, session management
├── slack-signing.guard.ts            # HMAC-SHA256 signature verification
└── dto/                              # Empty (no validation DTOs added)
```

_Actual structure differs from the original plan: controllers are split into 3 (events, OAuth callback, project-scoped endpoints) instead of 1 monolithic controller. Routes are project-scoped (`/api/projects/:projectId/slack/...`) rather than user-scoped._

### 2.2 Entity: `slack-workspace.entity.ts`  ✅ DONE

```typescript
@Entity('slack_workspaces')
export class SlackWorkspace {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project: Project;
  @Column()
  projectId: string;           // Workspace → Project (not User as originally planned)

  @Column()
  teamId: string;              // Slack team/workspace ID

  @Column()
  teamName: string;            // Human-readable workspace name

  @Column({ type: 'text' })
  accessTokenEncrypted: string; // AES-256-GCM encrypted

  @Column()
  botUserId: string;           // Bot's user ID in this workspace

  @Column({ type: 'simple-json', default: '[]' })
  scopes: string[];            // Granted OAuth scopes

  @Column({ default: true })
  isActive: boolean;

  @CreateDateColumn()
  createdAt: Date;
}
```

**Changed from plan:** Uses `projectId` (FK to Project) instead of `userId` (FK to User). Column name is `accessTokenEncrypted` (not `accessToken`). `scopes` uses `simple-json` with default `'[]'`.

### 2.3 Entity Changes: `chat-session.entity.ts`  ✅ DONE

```typescript
// Added to ChatSession:
@Column({ type: 'varchar', default: 'web' })
source: 'web' | 'slack';

@Column({ type: 'varchar', nullable: true })
slackChannelId: string | null;

@Column({ type: 'varchar', nullable: true })
slackThreadTs: string | null;
```

### 2.4 ChatMessage Slack Identity  ✅ DONE

Slack user identity is stored in the existing `metadata` JSONB field on `ChatMessage`:
```json
{
  "slackUserId": "U0123ABCD",
  "slackUserName": "John Doe",
  "slackMessageTs": "1234567890.123456"
}
```

### 2.5 Core Flow: Receiving Events & Mapping to Chat Sessions  ✅ DONE

```
User mentions @bot in Slack channel
  → Slack sends POST to /api/slack/events
  → SlackSigningGuard verifies HMAC-SHA256 signature
  → SlackController receives event
  → If type = "url_verification": respond 200 with { challenge }
  → If type = "event_callback":
      - app_mention: Process immediately (create session, stream AI, post to Slack)
      - message (with thread_ts, non-subtype): Process as thread reply
      - Other messages: Ignored

  → SlackService.processMessage():
      1. Look up SlackWorkspace by teamId → get bot token, projectId
      2. Look up Slack user name via users.info
      3. Find project from workspace.projectId
      4. Strip <@BOTID> mention prefix from text
      5. Find or create ChatSession (by channel+thread_ts for threads, by channel for @mentions)
         - All Slack sessions use agentId: 'slack-assistant'
         - Session title = first 100 chars of the question
      6. Show "is thinking…" indicator via assistant.threads.setStatus (below input box, like typing indicator)
      7. Stream AI via aiService.streamChat() (same as web)
      8. Post final response to channel via chat.postMessage()
      9. Clear thinking indicator via setStatus(status: "")
```

### 2.6 Slack Conversations in the Web Chat UI  ✅ DONE

Slack sessions appear in the existing web chat (`/projects/[id]/chat`) automatically:
- Sidebar shows `HashtagIcon` next to sessions where `source === "slack"`
- User messages display `slackUserName` with "from Slack" label
- Chat input is read-only for Slack sessions
- Sessions use `slack-assistant` agent
- **All rendering is inline in the page — no separate Slack components**

### 2.7 Request Verification (SlackSigningGuard)  ✅ DONE

- HMAC-SHA256 with `SLACK_SIGNING_SECRET`
- 5-minute timestamp window validation
- `main.ts` configured with `{ rawBody: true }` for raw body access

### 2.8 OAuth Flow  ✅ DONE

```
User clicks "Add to Slack" in frontend settings page
  → Frontend calls GET /api/projects/:projectId/slack/oauth?token={jwt}
    (JWT token in query param — needed for redirect from browser address bar)
  → SlackProjectController verifies JWT, builds state={ projectId, redirect } (base64)
  → Redirects to Slack OAuth authorize URL with scopes + state
  → User approves in Slack → Slack redirects to /api/slack/oauth/callback?code=...&state=...
  → SlackOAuthController:
     a. Decodes base64 state → { projectId, redirect }
     b. POSTs to slack.com/api/oauth.v2.access with code
     c. Encrypts access_token (AES-256-GCM)
     d. Upserts SlackWorkspace (projectId + teamId unique)
     e. Redirects to frontend: {FRONTEND_URL}{redirect}?connected=true&team={teamName}
  → Frontend Slack settings page shows "Connected to {teamName}" card
```

**Changed from plan:** OAuth init is project-scoped (`/api/projects/:projectId/slack/oauth`) with JWT token in query param. State is base64 JSON (not opaque token).

### 2.9 AI Slack Tools  ✅ EXTRA (not in original plan)

**`slack_fetch_history` tool** (`backend/src/ai/tools/slack-tools.ts`):
- Registered in `AiService.ensureToolMap()` → available to all agents
- Finds the most recently updated Slack session for the project
- Decrypts the workspace bot token, calls Slack API to fetch channel/thread history
- Resolves Slack user IDs to real names, formats messages chronologically
- The `slack-assistant` agent includes this tool

### 2.10 `slack-assistant` Agent  ✅ DONE

Built-in agent seeded on boot (`AgentsService.onModuleInit()`):
- **Tools:** `explore_codebase`, `kanban_manage`, `slack_fetch_history`
- **System prompt:** Instructs the AI to format all responses in Slack `mrkdwn` syntax, be concise, provide actionable responses.

---

## Phase 3: Frontend Changes  ✅ DONE

### 3.1 Slack Connection Settings Page  ✅ DONE

`frontend/src/app/(dashboard)/projects/[id]/settings/slack/page.tsx`:
- Lists connected workspaces (team name, avatar initial, badge)
- "Add to Slack" button (Slack-branded purple)
- "Disconnect" button per workspace
- Handles OAuth callback params (`?connected=true&team=...`, `?error=...`)
- "How it works" info section

### 3.2 API Client Changes  ✅ DONE

```typescript
// frontend/src/lib/api.ts
api.slack = {
  getWorkspaces: (projectId: string) =>
    request<SlackWorkspace[]>(`/api/projects/${projectId}/slack/workspaces`),
  getAuthUrl: (projectId: string) =>
    request<{ url: string }>(`/api/projects/${projectId}/slack/oauth`),
  disconnect: (projectId: string, workspaceId: string) =>
    request<void>(`/api/projects/${projectId}/slack/workspaces/${workspaceId}`,
      { method: 'DELETE' }),
}

// SlackWorkspace interface (note: has `userId` but entity has `projectId`):
interface SlackWorkspace {
  id: string;
  userId: string;        // Misnamed — actually projectId in the entity
  teamId: string;
  teamName: string;
  botUserId: string;
  scopes: string[];
  isActive: boolean;
  createdAt: string;
}
```

### 3.3 Chat Page Slack Adaptations  ✅ DONE

All inline in `chat/page.tsx` (no separate component files):
- **Sidebar:** `HashtagIcon` on sessions where `source === "slack"`
- **Header:** Slack icon, agent name, purple "Slack" badge for Slack sessions
- **Message bubbles:** `slackUserName` shown with "from Slack" label on user messages
- **Input bar:** Read-only with "Reply in Slack" hint for Slack sessions

**Changed from plan:** No separate `SlackWorkspaceCard`, `SlackOriginBadge`, or `SlackConnectButton` components were created. All Slack UI is embedded directly in the page files.

### 3.5 Sidebar Navigation  ✅ DONE

`(dashboard)/layout.tsx` includes `Slack` nav item linking to `/projects/[id]/settings/slack`.

### 3.6 Project Detail Page  ✅ DONE

`projects/[id]/page.tsx` has an Integration card with Slack logo linking to the Slack settings page.

---

## Phase 3.5: Slack Session Management  ✅ DONE

### Session Continuation (Same Channel)
Top-level `@mention`s in the same Slack channel now continue the **same** `ChatSession` instead of creating a new one each time.

- **First @mention:** Creates a new session (source: `slack`, `slackSessionEnded: false`)
- **Subsequent @mentions:** Finds the active un-ended session in the channel (matching `slackChannelId`, `slackThreadTs IS NULL`, `slackSessionEnded: false`) and continues it
- **Thread @mentions/replies:** Still map to their own thread-specific sessions (unchanged behavior)

### Session Expiry (Auto-end)
A session auto-ends after **10 minutes** of inactivity after the AI finishes responding. A **warning message** is posted after **7 minutes** (3 minutes before expiry). The timer does NOT run while the agent is thinking (timer paused during AI processing, starts when response is posted).

Implementation:
- `ChatSession.slackSessionExpiresAt` — set to `now + 10min` after AI responds (persisted for server-restart recovery)
- Warning: posted as a **separate new message** in Slack via `setTimeout` after 7 minutes (not edited into the response)
- Expiry: after 10 minutes of no new @mention, the session is ended and a "_conversation has ended due to inactivity_" message is posted
- `setTimeout` IDs stored in `Map<sessionId, {warning, expiry, channel, team}>` — cleared when a new @mention arrives or `/aijoe endconversation` is used

### Expiry Warning
After 7 minutes of inactivity (3 minutes before expiry), the system posts a **separate new message** in the Slack channel (not edited into the AI response):
```
💡 This conversation will be cleared after 3 minutes of inactivity.
Use /aijoe endconversation to end it now.
```
No warning appears immediately after the AI response — only when 3 minutes remain.

### Slash Command: `/aijoe endconversation`
- **Endpoint:** `POST /api/slack/commands` (Slack-signing verified)
- Finds the active session for the channel and marks it ended
- Posts confirmation: "_The AI conversation has been ended. The next @mention will start a new conversation._"
- **Requires Slack app configuration:** Register the `/aijoe` slash command in the Slack App dashboard pointing to `{BACKEND_URL}/api/slack/commands`

### Web UI for Ended Sessions
- Session sidebar shows an orange "Ended" badge on sessions with `slackSessionEnded: true`
- Chat header shows an "Ended" badge alongside "Slack"
- Input area shows a message explaining the conversation has ended

### Entity Fields Added
```typescript
// chat-session.entity.ts
@Column({ default: false })
slackSessionEnded: boolean;

@Column({ type: 'timestamptz', nullable: true })
slackSessionExpiresAt: Date | null;
```

---

## Phase 4: Slash Commands & Interactivity (Stretch)  🔲 PARTIALLY DONE

### 4.1 Slash Commands
- ✅ `/aijoe endconversation` — ends the active AI conversation in the channel
- 🔲 `/ai-project ask [question]` — inline query
- 🔲 `/ai-project status` — project status summary
- 🔲 `/ai-project docs` — request documentation for a file

### 4.2 Interactive Messages
- Buttons on AI responses: "Regenerate", "Open in App", "Approve/Reject" for actions
- Modals for structured input (e.g., create a new task)

### 4.3 Home Tab
- App Home showing recent queries, project stats, quick actions

---

## Phase 5: Multi-Workspace & Distribution  🔲 NOT STARTED

### 5.1 Slack App Directory
- Publish to Slack App Directory for installation in any workspace
- Requires full OAuth 2.0 flow with `state` param for CSRF protection

### 5.2 Per-Channel Project Mapping
- Currently: 1 project per Slack workspace
- Future: per-channel project mapping for more flexibility

---

## Implementation Status

| Step | What | Status | Notes |
|------|------|--------|-------|
| 1 | Create Slack app in Slack API console | ✅ Done | Real credentials in .env |
| 2 | Add `slack-workspace.entity.ts` | ✅ Done | Project-scoped (not user-scoped as planned) |
| 3 | Add Slack fields to `ChatSession` entity | ✅ Done | `source`, `slackChannelId`, `slackThreadTs` |
| 4 | Implement `SlackSigningGuard` | ✅ Done | HMAC-SHA256, 5-min window |
| 5 | Implement Slack controllers + OAuth | ✅ Done | 3 controllers, project-scoped routes |
| 6 | Implement `SlackService` (event → AI → Slack) | ✅ Done | Full message processing pipeline |
| 7 | `SlackModule` registration in `app.module.ts` | ✅ Done | Imports AuthModule, AiModule, TypeORM |
| 8 | Environment config + ngrok for local dev | ✅ Done | ngrok URL set as redirect URI |
| 9 | Frontend Slack settings page | ✅ Done | Connect/Disconnect workspace |
| 10 | Frontend chat page Slack adaptations | ✅ Done | Inline badges, icons, read-only input |
| 11 | Slack user names + channel history context | ✅ Done | Via `slack_fetch_history` AI tool |
| 12 | Thinking indicator via `setStatus` | ✅ Done | `assistant.threads.setStatus`, below input box like typing indicator |
| — | `slack_fetch_history` AI tool | ✅ Extra | Not in original plan; added for context |
| 13 | Session continuation (same-channel) | ✅ Done | `slackSessionEnded` + expiry logic |
| 14 | Session auto-expiry (10min timeout) | ✅ Done | Warning at 7min via `setTimeout`; timer paused during AI processing |
| 15 | Slash command `/aijoe endconversation` | ✅ Done | Requires Slack dashboard registration |
| 16 | Web UI session ended badges | ✅ Done | Sidebar + header badges, updated input text |
| 17 | More slash commands (`/aijoe ask`, etc.) | 🔲 Not started | |
| 18 | Interactive messages & modals | 🔲 Not started | |
| 19 | Multi-workspace support | 🔲 Not started | Current: 1 workspace per project |
| 20 | Slack App Directory submission | 🔲 Not started | |

---

## Architectural Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Slack SDK | `@slack/web-api` + manual HTTP | NestJS-idiomatic; Bolt doesn't fit NestJS DI patterns well |
| Event handling | Raw HTTP endpoint (not Socket Mode) | Works behind firewalls, no persistent WebSocket needed |
| Request verification | Custom NestJS Guard | Fits existing JwtAuthGuard pattern; Slack signatures are stateless |
| Token storage | AES-256-GCM encrypted (same as GitHub) | Reuse existing `encryption-key` pattern from `github.service.ts` |
| Streaming → Slack | `assistant.threads.setStatus` indicator then post | Native thinking indicator below input box (like typing); no pseudo-streaming edits needed |
| Agent | Existing `slack-assistant` (built-in, seeded) | Pre-configured for Slack mrkdwn formatting |
| URL verification | Challenge-response in controller | Standard Slack Events API handshake |
| Session storage | Same `ChatSession` / `ChatMessage` tables | Zero duplication; Slack conversations are first-class sessions |
| Chat UI reuse | Slack sessions appear in existing `/chat` page | No new UI page; inline badges + read-only input bar |
| OAuth strategy | Full OAuth 2.0 (project-scoped) | Required for multi-workspace; JWT token in query param for browser redirect |
| Workspace scoping | Project-scoped (SlackWorkspace → Project) | Each project connects its own Slack workspace |
| ChatMessage identity | `metadata` JSONB (not dedicated columns) | Flexible; avoids entity bloat for cross-cutting concern |
| AI context tool | `slack_fetch_history` tool | AI can fetch Slack conversation history for context |
| Session continuation | Same-channel top-level @mentions share a session | Prevents ballooning sessions; conversations feel natural |
| Session expiry | 10-min timeout + `/aijoe endconversation` + warning at 7min via `setTimeout` | Timer paused during AI processing; server restart uses persisted expiresAt for recovery |
| Thinking indicator | `assistant.threads.setStatus` below input box | Native Slack agent indicator; cleared explicitly after response |

---

## Key Technical Notes

1. **Slack's 3-second rule:** Events API requires HTTP 200 within 3 seconds. The controller acknowledges immediately. AI processing + response posting happens asynchronously via `void this.processMessage(...)`.

2. **Raw body access for signature verification:** NestJS configured with `rawBody: true` in `main.ts`:
   ```typescript
   const app = await NestFactory.create(AppModule, { rawBody: true });
   ```

3. **Thinking indicator:** `assistant.threads.setStatus` shows "is thinking…" below the message input box (like a typing indicator). The indicator `thread_ts` is decoupled from the response — the response is posted directly to the channel, then the indicator is explicitly cleared with `status: ""`.

4. **No pseudo-streaming:** Unlike the old placeholder message + `chat.update` approach, the `setStatus` indicator conveys activity natively. The full response is posted once when ready.

5. **No custom headers in SSE:** Slack events come as standard HTTP POST. Slack uses its own HMAC signature for authentication — no JWT auth token needed.

6. **Thread support:** When the user mentions @bot in a thread, `event.thread_ts` links all messages to the same session. Thread replies (without @mention) are also processed if they match an existing session.

7. **CORS note:** `POST /api/slack/events` receives server-to-server requests from Slack (no browser involved). NestJS CORS middleware does not block non-browser requests.

8. **Reusing the AI pipeline:** `SlackService` calls `AiService.streamChat()` — the same method the web SSE endpoint uses. No forked AI logic.

9. **OAuth JWT pattern:** `GET /api/projects/:projectId/slack/oauth?token={jwt}` — the JWT is passed as a query parameter because the browser will be redirected to a third-party URL (Slack), and query params survive redirects unlike `Authorization` headers.

10. **Disconnect = hard delete:** `disconnectWorkspace()` calls `repo.remove()` (hard delete), not `isActive = false` (soft-deactivate). The frontend interface has `userId` field but the entity uses `projectId`.

11. **Empty DTO directory:** `backend/src/slack/dto/` exists but is empty — Slack request validation relies on TypeScript types in `slack.service.ts` rather than NestJS `class-validator` DTOs.

12. **Two AES-256-GCM implementations:** Both `slack.service.ts` and `slack-tools.ts` have their own encrypt/decrypt functions. Consider extracting to a shared `encryption.service.ts`.

13. **Session continuation:** Top-level `@mention`s in the same channel continue the same session. Sessions auto-expire after 10 minutes of inactivity post-response. A warning is posted at 7 minutes (3 min before expiry). Timer is paused while AI processes — `slackSessionExpiresAt` is set post-response and cleared when a new mention arrives. On server restart, persisted `slackSessionExpiresAt` handles recovery; in-flight `setTimeout` timers are lost but the lazy check on the next mention compensates.

14. **Slash command registration:** The `/aijoe endconversation` command is handled by the backend but must be registered manually in the Slack App dashboard at https://api.slack.com/apps (Slash Commands → Create New Command → Request URL: `{BACKEND_URL}/api/slack/commands`).

15. **SlackSessionEnded vs deleted:** Ended sessions are preserved in the database (soft-ended via `slackSessionEnded = true`). They remain visible in the web UI chat history with an "Ended" badge. Workspace disconnect is a hard delete (`repo.remove()`).

16. **setStatus thread_ts:** `assistant.threads.setStatus` requires a `thread_ts` parameter but the response is posted to the channel without threading. The indicator's `thread_ts` is set to `event.thread_ts || event.ts` for the indicator location only — the response goes to the channel directly. The indicator is cleared explicitly after posting.
