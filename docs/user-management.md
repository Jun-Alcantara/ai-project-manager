# User Management

Per-project user management: a project owner generates a unique invite link, sends it to
someone, and that person signs up through the link. When registration completes they can log
in and see **only** the project the link was generated for.

Before this, every project belonged to exactly one user (`projects.userId`) and every
authorization check was "does this project row belong to the caller?". Access is now driven by
a **membership table**, so a project can have many users with different roles.

---

## Concepts

| Concept | Meaning |
| --- | --- |
| **Membership** | A row in `project_members` linking a user to a project with a role. Access to *anything* under a project (kanban, chat, context docs, clone, Slack…) requires one. |
| **Role** | `owner` or `member`. Owners administer the project; members work in it. |
| **Invite link** | A row in `project_invites` holding a random token. The link is public — anyone holding it can redeem it until it expires, is used up, or is revoked. |

### Roles

| Action | owner | member |
| --- | :---: | :---: |
| View project, kanban, chat, context | ✅ | ✅ |
| Update project name/description | ✅ | ❌ |
| Delete project | ✅ | ❌ |
| Link / unlink GitHub repositories | ✅ | ❌ |
| View member list | ✅ | ✅ |
| Create / revoke invite links | ✅ | ❌ |
| Change roles, remove members | ✅ | ❌ |

A project must always keep at least one owner — removing or demoting the last owner is
rejected with `400`.

---

## Data model

Two new entities (TypeORM, `synchronize: true` — tables are created on backend restart).

### `project_members` — [project-member.entity.ts](../backend/src/entities/project-member.entity.ts)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid | PK |
| `projectId` | uuid | FK → `projects`, `ON DELETE CASCADE`, indexed |
| `userId` | uuid | FK → `users`, `ON DELETE CASCADE`, indexed |
| `role` | varchar | `owner` \| `member`, default `member` |
| `createdAt` | timestamptz | joined-at |

Unique constraint `UQ_project_member (projectId, userId)` — a user can only be in a project once.

### `project_invites` — [project-invite.entity.ts](../backend/src/entities/project-invite.entity.ts)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid | PK |
| `projectId` | uuid | FK → `projects`, `ON DELETE CASCADE`, indexed |
| `token` | varchar | unique, `inv_` + 24 random bytes hex |
| `role` | varchar | role granted on acceptance |
| `note` | varchar? | free text, e.g. "Designer — Maria" |
| `email` | varchar? | when set, only this address may accept |
| `maxUses` | int? | `null` = unlimited |
| `useCount` | int | incremented on each successful join |
| `expiresAt` | timestamptz? | `null` = never expires |
| `revokedAt` | timestamptz? | set by revoke |
| `createdByUserId` | uuid | FK → `users` |
| `createdAt` | timestamptz | |

**Why the token is stored in plaintext** (unlike `project_api_tokens`, which are hashed): an
invite link's whole purpose is that the owner can re-open the page later and copy it again to
re-send it. It grants membership of exactly one project, is scoped by expiry/uses/email, and
can be revoked at any time.

Derived `status`, computed on read (never stored):

```
revoked  → revokedAt is set
expired  → expiresAt <= now
used_up  → maxUses is set and useCount >= maxUses
active   → otherwise
```

### Owner backfill

Projects created before this feature have no membership row. `ProjectsService.onModuleInit`
runs an idempotent insert on every boot:

```sql
INSERT INTO project_members ("projectId", "userId", role)
SELECT p.id, p."userId", 'owner' FROM projects p
WHERE NOT EXISTS (SELECT 1 FROM project_members m
                  WHERE m."projectId" = p.id AND m."userId" = p."userId")
```

`projects.userId` is kept as the "created by" record; it is no longer the access check.

---

## Authorization

All project-scoped access funnels through two methods in
[projects.service.ts](../backend/src/projects/projects.service.ts):

- **`findOne(projectId, userId)`** — any member. Throws `404 Project not found` when the caller
  has no membership, deliberately not `403`, so project existence isn't leaked to strangers.
- **`findOneAsOwner(projectId, userId)`** — owners only. Throws `403 Only project owners can
  perform this action`.
- **`findAllByUser(userId)`** — inner-joins `project_members`, so `GET /api/projects` returns
  exactly the projects the user belongs to.

Because `KanbanService`, `CloneController` and friends already delegated to
`projectsService.findOne(projectId, userId)`, membership propagates to every downstream feature
with no changes in those modules. `update`, `remove`, `setRepositories` and `clearRepositories`
were switched to `findOneAsOwner`.

MCP access is unchanged — it authenticates with a `project_api_tokens` row, which is already
bound to one project and one user.

---

## API

### Project-scoped (JWT required) — [members.controller.ts](../backend/src/projects/members.controller.ts)

| Method | Path | Who | Description |
| --- | --- | --- | --- |
| `GET` | `/api/projects/:projectId/members` | member | List members with role + joined-at |
| `PATCH` | `/api/projects/:projectId/members/:userId` | owner | `{ role }` — change a member's role |
| `DELETE` | `/api/projects/:projectId/members/:userId` | owner | Remove a member (204) |
| `GET` | `/api/projects/:projectId/invites` | owner | List invite links with status |
| `POST` | `/api/projects/:projectId/invites` | owner | Create an invite link |
| `DELETE` | `/api/projects/:projectId/invites/:inviteId` | owner | Revoke a link (204) |

`POST /invites` body — every field optional:

```jsonc
{
  "role": "member",       // or "owner"
  "note": "Designer — Maria",
  "email": "maria@x.com", // lock the link to one address
  "maxUses": 1,           // omit for unlimited
  "expiresInDays": 7      // omit for no expiry
}
```

Response (also the shape returned by `GET /invites`):

```jsonc
{
  "id": "45abb62d-…",
  "token": "inv_1b02054da3668dbb…",
  "url": "http://localhost:3000/invite/inv_1b02054da3668dbb…",
  "role": "member",
  "note": "QA",
  "email": null,
  "maxUses": 1,
  "useCount": 0,
  "expiresAt": "2026-08-05T01:56:26.746Z",
  "revokedAt": null,
  "createdAt": "2026-07-29T01:56:26.746Z",
  "status": "active"
}
```

`url` is built server-side from `FRONTEND_URL` (default `http://localhost:3000`) — set that env
var in production so generated links point at the right host.

### Public invite endpoints — [invites.controller.ts](../backend/src/projects/invites.controller.ts)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/invites/:token` | none | Landing-page details: project name/avatar, inviter name, role, expiry |
| `POST` | `/api/invites/:token/accept` | none | Register a new account **and** join the project |
| `POST` | `/api/invites/:token/join` | JWT | Join with an account that already exists |

`POST /accept` takes `{ firstName, lastName, email, password }` (same validation as normal
registration: names 2–50 chars, password ≥ 8) and returns a ready-to-use session:

```jsonc
{ "token": "<jwt>", "user": { "id": "…", "email": "…", … }, "projectId": "…" }
```

Error responses:

| Situation | Status | Message |
| --- | --- | --- |
| Unknown token | 404 | This invite link is not valid |
| Revoked | 403 | This invite link has been revoked |
| Past `expiresAt` | 403 | This invite link has expired |
| `useCount >= maxUses` | 403 | …used the maximum number of times |
| Email-locked, different email | 403 | This invite is reserved for `<email>` |
| Email already registered (on `/accept`) | 409 | Log in, then open the invite link again to join |

`POST /join` is idempotent: if the caller is already a member it returns
`{ projectId, alreadyMember: true }` without consuming a use of the link.

---

## Frontend

### `/projects/:id/settings/members` — user management page

[page.tsx](../frontend/src/app/(dashboard)/projects/[id]/settings/members/page.tsx). Reachable
from the **Users** item in the project sidebar and from the **Team** card on the project detail
page.

- **Invite link generator** (owners only) — role, expiry (never / 1 / 7 / 30 days), usable-by
  (one person / up to 5 / unlimited), optional note. Generating copies the link to the clipboard
  immediately.
- **Invite links list** (owners only) — status chip, uses, expiry, note, full URL with a Copy
  button, and Revoke for active links.
- **Members list** (all members) — name, email, role. Owners get an inline role dropdown and a
  Remove button; members see a read-only role chip.

Ownership is derived client-side from the member list (`members.some(m => m.userId === me &&
m.role === 'owner')`), which is why the page only requests `/invites` when the viewer is an
owner — that endpoint would 403 otherwise.

### `/invite/:token` — invite landing page

[page.tsx](../frontend/src/app/invite/[token]/page.tsx). Public route, outside the `(dashboard)`
auth guard.

- Loads the invite and shows "*Owner Name* invited you to collaborate as a **member**".
- **Signed out** → registration form (first/last name, email, password + strength meter,
  confirm). If the invite is email-locked the email is pre-filled and read-only. On success the
  returned JWT is adopted via `useAuth().setSession(...)` and the user lands on the project.
- **Signed in** → "You are signed in as …" with a Join button, plus *Use a different account*
  (logs out and shows the registration form).
- Already have an account? links to `/login?next=/invite/<token>`. The login page now honours a
  `next` query param (relative paths only) so the user returns to the invite after logging in.

Invalid/expired/revoked links render an "Invite unavailable" card with the server's reason.

### Supporting changes

- [api.ts](../frontend/src/lib/api.ts) — `api.projects.members.*`, `api.projects.invites.*`,
  `api.invites.*`, plus the `ProjectMember` / `ProjectInvite` / `PublicInvite` types.
- [auth-context.tsx](../frontend/src/contexts/auth-context.tsx) — new `setSession(token, user)`
  for sessions created outside login/register.

---

## Flow

```
Owner                        Backend                        Invitee
  │  POST /projects/:id/invites  │                             │
  ├─────────────────────────────>│  insert project_invites     │
  │  { url: /invite/inv_… }      │                             │
  │<─────────────────────────────┤                             │
  │                                                            │
  │  sends link (Slack/email/…) ──────────────────────────────>│
  │                              │  GET /api/invites/:token    │
  │                              │<────────────────────────────┤
  │                              │  project + inviter + role   │
  │                              ├────────────────────────────>│
  │                              │  POST /invites/:token/accept│
  │                              │<────────────────────────────┤
  │                              │  create user                │
  │                              │  insert project_members     │
  │                              │  useCount += 1              │
  │                              │  { jwt, projectId }         │
  │                              ├────────────────────────────>│
  │                                              redirect → /projects/:id
```

---

## Verified behaviour

End-to-end against the running dev stack:

- Creating a project inserts an `owner` membership for the creator.
- Owner backfill produced `owner` rows for all five pre-existing projects.
- Invite creation returns a usable `url`; the public lookup shows project + inviter.
- Accepting registers the user, joins the project, and returns a working JWT.
- The invitee's `GET /api/projects` returns **only** the invited project; the project detail
  endpoint returns `200`, and kanban boards under it return `200`.
- The invitee gets `403` on `DELETE /api/projects/:id` and on `GET /invites` (owner-only).
- A second lookup of a `maxUses: 1` link returns `403 … maximum number of times`.
- A user with no membership gets `404` on the project — existence is not leaked.

---

## Notes and limits (candidates for the next pass)

- **No emails are sent.** The owner copies the link and delivers it themselves. Wiring an email
  provider to `POST /invites` with an `email` set is the natural next step.
- **Only two roles.** No read-only/viewer tier, and no per-feature permissions (a member can
  edit the kanban board and use chat).
- **No "leave project"** endpoint for members; an owner has to remove them.
- **No pending-invite list per person** — an invite isn't tied to an invitee until it's redeemed
  (unless email-locked).
- **`projects.userId`** still exists as the creator record. If the original creator is ever
  removed from the project, that column becomes stale; nothing reads it for authorization.
- **Global signup is still open** at `/register`. Anyone can create an account and their own
  projects; invites only control access to *existing* projects. Closing public signup would be a
  separate decision.
