# Slack DM Notifications for Mentions — Plan

## Context

Slack today is purely inbound/channel-based: every `chat.postMessage` in
`backend/src/slack/slack.service.ts` fires in reply to something typed in
Slack (an `@mention`, a thread reply, a session-timeout follow-up). There's no
path from an app-side event to a Slack message.

Separately, `backend/src/notifications/notifications.service.ts` already
fires one event — `comment_mention`, created in `kanban.service.ts`
(`announceComment`, `updateComment`) — but only delivers it over SSE to the
in-app bell. The goal: when that fires, also DM the mentioned person in
Slack, if we can resolve who they are there.

Decisions already made with the user:
- **Default identity link:** resolve via Slack's `users.lookupByEmail` against
  the project's connected workspace, matched to `User.email`. No setup needed
  for anyone whose Slack email matches their app login email.
- **Default on:** DMs are sent for everyone we can resolve, with a per-project
  toggle to turn them off.
- **Email mismatch — verified link, not free text:** the user's own account
  email (`junalcantara.dev@gmail.com`) differs from their Slack email
  (`dev2@plpsolutions.com.au`), so the automatic match won't find them. A
  free-text "enter your Slack email" field was considered and **rejected**:
  nothing would stop someone from typing a *teammate's* email and having that
  teammate's notifications (and Slack identity — confirmable via a lookup
  endpoint) redirected/exposed to them. Instead, linking a non-matching Slack
  account requires proving control of it via the bot's existing slash command
  — see below.

## Circular-dependency constraint

`SlackModule` imports `AiModule` (for the bot's chat feature), `AiModule`
imports `KanbanModule`, and `KanbanModule` already imports
`NotificationsModule`. If `NotificationsModule` imported `SlackModule` to get
`SlackService`, that closes a cycle:
`NotificationsModule → SlackModule → AiModule → KanbanModule → NotificationsModule`.

Fix: pull the DM-sending logic into a new, dependency-free module —
`SlackNotifierModule` / `SlackNotifierService` — that only needs the
`SlackWorkspace` repo and `ConfigService`. Both `SlackModule` and
`NotificationsModule` import it; neither depends on the other.

## Verified linking mechanism (fixes the email-mismatch case securely)

No new infrastructure needed — the app has no email-sending capability at all
today (project invites are copy-a-link, not sent mail; see
`backend/src/projects/members.service.ts`), so "verify by emailing a
confirmation" would mean building a whole subsystem. The bot already gives us
something stronger for free: Slack's own attestation of who ran a command.

1. User clicks "Link Slack account" in the project's Slack settings page →
   `POST /api/projects/:projectId/slack/link-code`. Backend generates a random
   6-character code, stores it in-memory (mirroring the existing
   `activeTimers: Map<...>` pattern in `slack.service.ts:81-89` — short-lived,
   fine to lose on restart) keyed by the code, valued `{ userId, projectId, expiresAt }`,
   10-minute TTL. Returns `{ code, expiresAt }`.
2. Frontend shows: "In Slack, message the bot: `/aijoe link X7K2QP`" and polls
   `GET .../slack/preferences` every few seconds while a code is pending.
3. User runs that slash command. It hits the existing
   `POST /api/slack/commands` → `SlackService.handleSlashCommand`
   (`slack.service.ts:547-597`), which gets a new `link <code>` branch
   alongside the existing `endconversation` one.
4. The handler looks up the code in the pending-links map. `payload.user_id`
   and `payload.team_id` come from Slack itself — not user input — so they
   can't be spoofed, the same trust basis the existing `endconversation`
   command already relies on. On a match: verify `payload.team_id` belongs to
   a `SlackWorkspace` connected to `pendingLink.projectId` (reject with a
   clear error otherwise — e.g. running it in the wrong workspace), then save
   `ProjectMember.slackUserId = payload.user_id` and
   `ProjectMember.slackWorkspaceId = workspace.id` for
   `(pendingLink.projectId, pendingLink.userId)`, delete the pending entry,
   reply `{ text: "✅ Linked — you'll get DMs here for mentions in this project." }`.
5. Settings page shows link status: "Linked as {slackDisplayName}" (resolved
   via `users.info` at link time and cached in preferences, or re-resolved on
   read) with an "Unlink" button, or "Not linked — using automatic match on
   {accountEmail}" otherwise.

Nobody can link an account they don't control: doing so requires literally
running a slash command from inside that Slack account's session.

## Backend changes

**1. `backend/src/slack/slack-notifier.service.ts` + `slack-notifier.module.ts` (new)**
- `resolveSlackUserByEmail(projectId, email): Promise<{ id: string; name: string; workspaceId: string } | null>`
  - Loads all `SlackWorkspace` rows for `projectId` (`isActive: true`).
  - For each: decrypt bot token (same AES-256-GCM scheme as
    `slack.service.ts:607-649` — duplicated rather than shared, matching the
    existing duplication with `slack-tools.ts` per note #12 in
    `SLACK_INTEGRATION_PLAN.md`), `new WebClient(token)`,
    `client.users.lookupByEmail({ email })`.
  - Swallow "not found"/API errors per workspace (log at debug), try the next
    workspace, return the first hit or `null`.
- `sendDirectMessage(workspaceId, slackUserId, text): Promise<boolean>` —
  loads that one `SlackWorkspace` by id, decrypts its token,
  `client.chat.postMessage({ channel: slackUserId, text })`.
- `getDisplayName(workspaceId, slackUserId): Promise<string | null>` — for
  rendering "Linked as {name}" without storing a name that can go stale.
- Module only registers `TypeOrmModule.forFeature([SlackWorkspace])` — no
  `AiModule`, no `AuthModule`.

**2. `backend/src/slack/slack.service.ts`**
- Add `users:read.email` to the bot scopes list in `getAuthorizationUrl()`
  (`slack.service.ts:442-449`). Already-connected workspaces keep their old
  token until reconnected — lookups against them just fail closed, so this
  ships safely, but every project needs someone to click "Add to Slack" again
  to get the automatic-match path working. (Not needed for the verified-link
  path, which never calls `lookupByEmail`.)
- New in-memory `pendingLinks: Map<string, { userId, projectId, expiresAt }>`
  plus `createLinkCode(projectId, userId)` and a `link` branch in
  `handleSlashCommand` (`slack.service.ts:547-597`), as described above.
- Add `getDmPreference(projectId, userId)` / `setDmPreference(projectId, userId, dmEnabled)`
  and `unlinkSlackAccount(projectId, userId)`, operating on the new
  `ProjectMember` columns. Requires adding `ProjectMember` to `SlackModule`'s
  `TypeOrmModule.forFeature([...])`.

**3. `backend/src/slack/slack-project.controller.ts`**
- `GET /api/projects/:projectId/slack/preferences` → `{ dmEnabled, linked: boolean, slackDisplayName?, accountEmail }`.
- `PATCH /api/projects/:projectId/slack/preferences` — body `{ dmEnabled: boolean }`.
- `POST /api/projects/:projectId/slack/link-code` → `{ code, expiresAt }`.
- `DELETE /api/projects/:projectId/slack/link` → unlink.
- All behind `JwtAuthGuard` + `ModuleAccessGuard`, scoped to `req.user.id`
  (same pattern as `listWorkspaces`/`disconnectWorkspace`).

**4. `backend/src/entities/project-member.entity.ts`**
- `@Column({ default: true }) slackDmNotificationsEnabled: boolean;`
- `@Column({ type: 'varchar', nullable: true }) slackUserId: string | null;`
- `@Column({ type: 'varchar', nullable: true }) slackWorkspaceId: string | null;`
  (which connected workspace `slackUserId` belongs to — a project can have
  more than one workspace connected, so this pins the right bot token.)

**5. Migration** — new file `backend/src/migrations/<ts>-SlackDmNotifications.ts`
  (next after `1788000000000-Documents.ts`): adds all three columns.

**6. `backend/src/notifications/notifications.service.ts`**
- Inject `SlackNotifierService` and `ConfigService` (for `FRONTEND_URL`, same
  lookup pattern as `slack.service.ts:438`).
- In `notifyMentions`, change the `memberRepo.find(...)` at line 50 to include
  `relations: { user: true }` so `member.user.email` and the new columns are
  all available without an extra query.
- After the existing SSE publish loop, for each saved notification whose
  member has `slackDmNotificationsEnabled`, fire (not await — keep
  `notifyMentions` fast, matching the existing `void ...catch(...)` pattern in
  `slack.service.ts:111`):
  - if `member.slackUserId` is set (verified link) →
    `slackNotifier.sendDirectMessage(member.slackWorkspaceId, member.slackUserId, text)`
  - else → `slackNotifier.resolveSlackUserByEmail(notice.projectId, member.user.email)`
    then send if found.
  - `text` is Slack mrkdwn:
    `` `${actorName} mentioned you in <${frontendUrl}/projects/${projectId}/kanban/${boardId}?taskId=${taskId}|${taskReference ?? taskTitle}>:\n>${excerpt}` ``

**7. `backend/src/notifications/notifications.module.ts`**
- Import the new `SlackNotifierModule`.

## Frontend changes

**8. `frontend/src/lib/api.ts`** — extend `api.slack` (next to `getWorkspaces`, line ~1429):
- `getPreferences(projectId)` → `GET .../slack/preferences`
- `setPreferences(projectId, dmEnabled)` → `PATCH .../slack/preferences`
- `requestLinkCode(projectId)` → `POST .../slack/link-code`
- `unlink(projectId)` → `DELETE .../slack/link`

**9. `frontend/src/app/(dashboard)/projects/[id]/settings/slack/page.tsx`**
- On mount, fetch preferences (`dmEnabled`, `linked`, `slackDisplayName`, `accountEmail`).
- New card section, "DM notifications":
  - A `Switch` (heroui — already used in `kanban/[boardId]/page.tsx` and
    `admin/agents/[id]/page.tsx`), labeled "Notify me by Slack DM when I'm
    mentioned in a comment", saved immediately via `api.slack.setPreferences`.
  - If `linked`: "Linked as {slackDisplayName}" + "Unlink" button.
  - If not linked: "We'll match you automatically by your account email
    ({accountEmail}). If your Slack email is different, link your account
    manually:" + "Link Slack account" button → shows the generated code and
    the `/aijoe link {code}` instruction, polling preferences until `linked`
    flips true or the code expires.

## What's explicitly out of scope

- Only `comment_mention` gets a DM — it's the only notification type that
  exists today; new notification types would each opt in the same way.
- No caching of the email→Slack-ID lookup for the automatic-match path —
  comment mentions are low-volume; add a cache later only if this becomes a
  rate-limit problem.
- No changes to the existing channel/bot-mention chat flow.

## Verification

- `cd backend && npm run build` (tsc) to confirm the new module wiring
  doesn't reintroduce the circular-dependency error Nest raises at boot.
- Start the backend, confirm it boots clean (Nest logs each module's routes)
  — this is the real test for the circular-import fix.
- Run the new migration against the dev DB; confirm the three new
  `project_members` columns exist with the right defaults/nullability.
- Manually reconnect a test project's Slack workspace ("Add to Slack" again)
  so the token picks up `users:read.email`; confirm the OAuth consent screen
  now lists the new "View email addresses" permission.
- On the Slack settings page, click "Link Slack account," get the code, run
  `/aijoe link <code>` from the account using `dev2@plpsolutions.com.au` in
  Slack, confirm the bot replies with success and the settings page flips to
  "Linked as Dev Two."
- Post a comment mentioning that project member; confirm a DM arrives in
  Slack from the bot, and that toggling the preference off suppresses it
  (SSE/bell notification still fires either way).
- Separately, confirm a project member whose Slack email already matches
  their account email gets DM'd with no linking step at all.
