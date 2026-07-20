# Slack Integration Plan

## Current State

- **Backend:** NestJS 11, TypeORM, PostgreSQL, JWT auth
- **AI:** DeepSeek-backed AI engine with agents, streaming chat, tools
- **Slack today:** Only a `slack-assistant` agent (formats responses in Slack `mrkdwn`). **No actual Slack platform integration exists** — no SDK, no webhooks, no OAuth.

---

## Phase 1: Slack App Setup

### 1.1 Create Slack App
- Create a Slack app at https://api.slack.com/apps
- Configure:
  - **Bot Token Scopes:** `app_mentions:read`, `chat:write`, `channels:history`, `channels:read`, `team:read`, `users:read`
  - **Event Subscriptions:** Enable, subscribe to `app_mention`
  - **Request URL:** `{BACKEND_URL}/api/slack/events`
  - **Redirect URL (OAuth):** `{BACKEND_URL}/api/slack/oauth/callback`
  - **Slash Commands (optional future):** e.g. `/ai-project [query]`
  - **Interactivity (optional future):** Enable for button/modal interactions

### 1.2 Environment Variables (`backend/.env`)
```env
SLACK_CLIENT_ID=          # Slack OAuth client ID
SLACK_CLIENT_SECRET=      # Slack OAuth client secret
SLACK_SIGNING_SECRET=     # Verifies incoming events are from Slack
SLACK_REDIRECT_URI=       # OAuth redirect URL (same as configured in Slack App)
```
> For local dev, use [ngrok](https://ngrok.com) to expose `localhost:3001` as a public URL for both the Events API Request URL and OAuth redirect.

---

## Phase 2: Backend — New `slack/` Module

### 2.1 Module Structure
```
backend/src/slack/
├── slack.module.ts              # Imports TypeORM, AuthModule, AiModule
├── slack.controller.ts          # POST /api/slack/events, GET /api/slack/oauth, GET /api/slack/oauth/callback
├── slack.service.ts             # Event processing, request verification, AI dispatch, message posting
├── slack-signing.guard.ts       # Verifies x-slack-signature + x-slack-request-timestamp headers
├── dto/
│   ├── slack-event.dto.ts       # Typed event payloads (url_verification, event_callback)
│   └── slack-oauth-query.dto.ts
└── slack-workspace.entity.ts    # DB entity linking a user to a Slack workspace
```

### 2.2 Entity: `slack-workspace.entity.ts`
```typescript
@Entity('slack_workspaces')
export class SlackWorkspace {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User)
  user: User;
  @Column()
  userId: string;

  @Column()
  teamId: string;          // Slack team/workspace ID

  @Column()
  teamName: string;        // Human-readable workspace name

  @Column({ type: 'text' })
  accessToken: string;     // Encrypted (AES-256-GCM, same pattern as github.service.ts)

  @Column()
  botUserId: string;       // The bot's user ID in this workspace

  @Column({ type: 'jsonb', default: '{}' })
  scopes: string[];        // Granted OAuth scopes

  @Column({ default: true })
  isActive: boolean;

  @CreateDateColumn()
  createdAt: Date;
}
```

### 2.3 Entity Changes: `chat-session.entity.ts`
Add fields to link chat sessions back to Slack conversations (so they appear in the web UI):
```typescript
// Add to ChatSession entity:
@Column({ type: 'varchar', default: 'web' })
source: 'web' | 'slack';           // How this conversation was started

@Column({ type: 'varchar', nullable: true })
slackChannelId: string | null;     // Slack channel ID

@Column({ type: 'varchar', nullable: true })
slackThreadTs: string | null;      // Slack thread_ts (null = top-level message)
```

### 2.4 Entity Changes: `chat-message.entity.ts`
Store the Slack user identity on user-role messages:
```
// No entity change needed — store in existing `metadata` JSONB field:
{
  slackUserId: "U0123ABCD",
  slackUserName: "John Doe",
  slackMessageTs: "1234567890.123456"
}
```

### 2.5 Core Flow: Receiving `app_mention` Events & Mapping to Chat Sessions

```
User mentions @bot in Slack channel
  → Slack sends POST to /api/slack/events
    (with x-slack-signature + x-slack-request-timestamp headers)
  → SlackSigningGuard verifies request authenticity
  → SlackController receives event
  → If type = "url_verification": respond 200 with { challenge } (Slack handshake)
  → If type = "event_callback" and event.type = "app_mention":

      // 1. Resolve identity & workspace
      a. Extract: channel, user (Slack user ID), text, thread_ts, team_id from event
      b. Look up SlackWorkspace by team_id → get bot token, userId (our app user)
      c. Look up project associated with this SlackWorkspace (or default project)

      // 2. Find or create a ChatSession (thread-awareness)
      d. If event.thread_ts exists:
           → Find existing session by slackChannelId + slackThreadTs
           → If not found, create new session with slackThreadTs populated
      e. If top-level message (no thread_ts):
           → Create new session

      // 3. Store the incoming Slack message
      f. Create ChatMessage: {
           sessionId, role: "user", content: sanitized text,
           metadata: { slackUserId, slackUserName, slackMessageTs }
         }
      g. Look up Slack user name via users.info API (or use event.user if pre-populated)

      // 4. Run AI — EXACT same call as web chat
      h. streamChat(sessionId, projectId, cleanedText)
           → Uses slack-assistant agent (set via session.agentId)
           → AI explores codebase, replies in Slack mrkdwn format

      // 5. Store AI response + post to Slack
      i. AI response saved as ChatMessage (role: "assistant") — NOT a separate code path
      j. Post final response to Slack via chat.postMessage (in thread if applicable)
      k. Acknowledge HTTP 200 within 3 seconds (async processing after step f)
```

### 2.6 Slack Conversations in the Web Chat UI

Once a Slack mention is processed, the session and messages are stored in the same `chat_sessions` / `chat_messages` tables. **The existing chat page at `/projects/[id]/chat` displays them automatically** — no new UI needed.

What the user sees in the chat sidebar:
```
┌─ Sessions ──────────────────┐
│ [+] New chat                │
│ ─────────────────────────── │
│ 💬 How do I add auth?       │  ← web origin
│ #️⃣ #general — Mon 3:15 PM  │  ← Slack origin (badged)
│ #️⃣ #backend-dev thread     │  ← Slack thread (badged)
└─────────────────────────────┘
```

**Details visible in the message area:**
- User messages show the Slack user's name and avatar (from `metadata.slackUserName`)
- AI responses use the existing `AIContent` / `ToolCallsBubble` renderers — identical rendering
- A small badge (e.g. `from Slack · #general`) on user messages distinguishes origin

**What DOESN'T need to change:**
- Chat page layout/sidebar — sessions are just rows in the list
- Message rendering — same `<AIContent>`, `<CodeBlock>`, `<ToolCallCard>`
- SSE streaming logic — same `EventSource` on the same endpoint
- Session CRUD — same `GET/POST /api/chat/sessions`

**What DOES need minor changes:**
- `ChatSession` entity: add `source`, `slackChannelId`, `slackThreadTs` (Section 2.3)
- Chat page sidebar: show a Slack icon on sessions where `source === "slack"`
- User messages in chat: show `metadata.slackUserName` when available
- **Read-only input:** For Slack-originated sessions, the chat input should be disabled or show a hint ("Reply in Slack"). The user reads the conversation in the web UI but replies via Slack.

### 2.7 Request Verification (SlackSigningGuard)
- Slack signs every event request with HMAC-SHA256 using the signing secret
- Must verify within 5 minutes of `x-slack-request-timestamp`
- Pattern: `v0=${hmacSha256("v0:${timestamp}:${rawBody}", signingSecret)}`
- **Important:** Need raw body access. In NestJS, use `rawBody: true` in `main.ts` bootstrap options or a middleware that captures the raw body before NestJS parses it.

### 2.8 OAuth Flow (User connects Slack workspace)

```
User clicks "Add to Slack" in our frontend
  → Frontend opens popup/tab to {BACKEND_URL}/api/slack/oauth
    (with ?state={csrf_token}&redirect=/settings/slack)
  → Backend redirects to Slack OAuth authorize URL:
    https://slack.com/oauth/v2/authorize?client_id=...&scope=...&state=...
  → User approves scopes + selects workspace in Slack UI
  → Slack redirects to {BACKEND_URL}/api/slack/oauth/callback?code=...&state=...
  → Backend:
     a. Verify state param (CSRF protection)
     b. POST to https://slack.com/api/oauth.v2.access with code
     c. Receive: { access_token, team: { id, name }, bot_user_id, scope }
     d. Encrypt access_token (AES-256-GCM)
     e. Upsert SlackWorkspace row (team_id + userId unique)
     f. Redirect browser back to FRONTEND_URL/settings/slack?connected=true&team={teamName}
  → Frontend settings page shows "Connected to {teamName}" card
```

### 2.9 Message Posting to Slack (`chat.postMessage`)
```typescript
// SlackMessageService — called after AI response is fully generated
await slackClient.chat.postMessage({
  channel: channelId,
  text: aiResponse,       // Already in Slack mrkdwn from slack-assistant agent
  thread_ts: threadTs,    // Reply in thread if applicable
  unfurl_links: false,
});

// For long responses (pseudo-streaming):
// 1. Send initial placeholder: chat.postMessage({ text: "Thinking..." })
// 2. Periodically call chat.update({ ts: messageTs, text: accumulatedResponse })
// 3. Final update with complete response
```

---

## Phase 3: Frontend Changes

### 3.1 Slack Connection Settings Page
```
frontend/src/app/(dashboard)/settings/slack/
├── page.tsx              # Slack workspace management
```

### 3.2 Components
- **SlackWorkspaceCard** — shows connected workspaces (team name, scopes, disconnect button)
- **SlackConnectButton** — "Add to Slack" button (Slack-branded, opens OAuth popup or redirect)
- **SlackOriginBadge** — small badge on chat messages showing "from Slack · #channel"

### 3.3 Chat Page Adaptations for Slack Sessions
- **Sidebar:** Show Slack icon (e.g. `HashtagIcon`) next to sessions where `source === "slack"`
- **Message bubbles:** Show Slack user name on user-role messages from Slack
- **Input bar:** Disable/replace with "Reply in Slack" hint for Slack-originated sessions
- **Session title:** Auto-generated from channel name or first message content

### 3.4 Dashboard Slack Status Widget (optional)
- Quick glance: "3 Slack conversations active" or notification count

### 3.5 API Client Changes (`frontend/src/lib/api.ts`)
```typescript
api.slack = {
  getWorkspaces: () => request<SlackWorkspace[]>('/slack/workspaces'),
  getAuthUrl: () => request<{ url: string }>('/slack/oauth'),
  disconnect: (workspaceId: string) => request<void>(`/slack/workspaces/${workspaceId}`, { method: 'DELETE' }),
}
```

---

## Phase 4: Slash Commands & Interactivity (Stretch)

### 4.1 Slash Commands
- `/ai-project ask [question]` — inline query
- `/ai-project status` — project status summary
- `/ai-project docs` — request documentation for a file

### 4.2 Interactive Messages
- Buttons on AI responses: "Regenerate", "Open in App", "Approve/Reject" for actions
- Modals for structured input (e.g., create a new task)

### 4.3 Home Tab
- App Home showing recent queries, project stats, quick actions

---

## Phase 5: Multi-Workspace & Distribution

### 5.1 Slack App Directory
- Publish to Slack App Directory for installation in any workspace
- Requires full OAuth 2.0 flow with `state` param for CSRF protection

### 5.2 Workspace/Project Mapping
- Each SlackWorkspace → 1 project (configured on connection)
- Or: per-channel project mapping (flexible, later)

---

## Implementation Order

| Step | What | Effort | Dependencies |
|------|------|--------|-------------|
| 1 | Create Slack app in Slack API console | Small | None |
| 2 | Add `slack-workspace.entity.ts` | Small | Step 1 |
| 3 | Add `source`, `slackChannelId`, `slackThreadTs` to `ChatSession` entity | Small | None |
| 4 | Implement `SlackSigningGuard` (request verification) | Small | Step 1 |
| 5 | Implement `SlackController` + OAuth endpoints | Medium | Steps 2, 4 |
| 6 | Implement `SlackService` (event → session → AI → post to Slack) | Large | Steps 3, 5 |
| 7 | `SlackModule` registration in `app.module.ts` | Tiny | Steps 2-6 |
| 8 | Environment config + ngrok for local dev | Small | Step 1 |
| 9 | Frontend Slack settings page (Connect/Disconnect) | Medium | Steps 5 |
| 10 | Frontend chat page Slack adaptations (badges, disabled input) | Small | Step 3, 6 |
| 11 | Fetch Slack user names + channel history for context | Medium | Step 6 |
| 12 | Pseudo-streaming message updates (`chat.update`) | Small | Step 6 |
| 13 | Slash commands | Medium | Step 6 |
| 14 | Interactive messages & modals | Large | Step 6 |
| 15 | Multi-workspace support | Large | Step 5 |
| 16 | Slack App Directory submission | Small | Step 15 |

### MVP Scope (Steps 1–10)
- Full OAuth "Add to Slack" flow (user authenticates → bot installs into workspace)
- Bot responds when @mentioned in any channel
- Conversations saved as `ChatSession` / `ChatMessage` rows
- Slack conversations visible in the existing web chat UI (read-only)
- Uses existing `slack-assistant` agent for Slack mrkdwn formatting
- Slack settings page in frontend (connect/disconnect workspace)

---

## Architectural Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Slack SDK | `@slack/web-api` + manual HTTP | NestJS-idiomatic; Bolt doesn't fit NestJS DI patterns well |
| Event handling | Raw HTTP endpoint (not Socket Mode) | Works behind firewalls, no persistent WebSocket needed |
| Request verification | Custom NestJS Guard | Fits existing JwtAuthGuard pattern; Slack signatures are stateless |
| Token storage | AES-256-GCM encrypted (same as GitHub) | Reuse existing `encryption-key` pattern from `github.service.ts` |
| Streaming → Slack | Buffer then post + `chat.update` | Slack has no streaming API; pseudo-stream with progressive updates |
| Agent | Existing `slack-assistant` | Already trained on Slack mrkdwn formatting |
| URL verification | Challenge-response in controller | Standard Slack Events API handshake |
| Session storage | Same `ChatSession` / `ChatMessage` tables | Zero duplication; Slack conversations are first-class sessions |
| Chat UI reuse | Slack sessions appear in existing `/chat` page | No new UI page; only minor badges + read-only input bar |
| OAuth strategy | Full OAuth 2.0 from MVP (not env-only token) | Required for multi-workspace; simpler than hybrid approach |

---

## Key Technical Notes

1. **Slack's 3-second rule:** Events API requires HTTP 200 within 3 seconds. The controller acknowledges immediately after storing the user message. AI processing + response posting happens asynchronously.

2. **Raw body access for signature verification:** NestJS must be configured with `rawBody: true` in `main.ts`:
   ```typescript
   const app = await NestFactory.create(AppModule, { rawBody: true });
   ```

3. **Rate limits:** Slack allows ~1 message per second per channel. For rapid AI responses, buffer and send once.

4. **Message updating:** For streaming-like UX, use `chat.postMessage` initially, then `chat.update` to progressively replace the message with longer content (pseudo-streaming).

5. **No custom headers in SSE:** Unlike the existing SSE patterns in the codebase (chat, clone), Slack events come as standard HTTP POST. No auth token workaround needed — Slack uses its own HMAC signature for authentication.

6. **Thread support:** When the user mentions @bot in a thread, the `event.thread_ts` field is populated. The session's `slackThreadTs` is set, and all messages (Slack → DB, AI → Slack) stay in that thread.

7. **CORS note:** `POST /api/slack/events` receives server-to-server requests from Slack (no browser involved). NestJS CORS middleware does not block non-browser requests, so no special configuration needed.

8. **Reusing the AI pipeline:** `SlackService` calls `AiService.streamChat()` — the same method the web SSE endpoint uses. No forked AI logic. The only difference is where the output goes: web UI (SSE stream) vs. Slack API (`chat.postMessage`).

9. **Chat session lifecycle for Slack:** A session is created per Slack thread. If a user @mentions the bot multiple times in the same thread, all messages go into the same session. Top-level mentions each get their own session (unless we decide to group by channel later).

10. **User identity mapping:** The Slack user who mentions the bot is stored in `ChatMessage.metadata`. The "authenticated user" for the session is the user who owns the `SlackWorkspace` (our app user). This means in the web UI, all Slack messages in a session appear to come from our user's perspective, with the Slack user's name in metadata — a design tradeoff worth reviewing.
