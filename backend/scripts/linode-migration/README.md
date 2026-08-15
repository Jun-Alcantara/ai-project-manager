# Linode → Render data migration

One-time move of the data from the old Linode deployment into the Render
database. Kept for the record, and because a second run against a different
target is plausible.

## What is here

| File | |
|---|---|
| `stage-schema.sql` | The old Linode tables, recreated in a `linode` schema — no constraints, it is a landing pad |
| `load.sql` | The transform: staging → current schema, in one transaction |
| `migrate.sh` | Runs the three steps and drops the staging schema |

`stage-data.sql` is **not** committed. It holds password hashes, encrypted git
tokens and real user emails. It lives outside the repo.

## Regenerating the data file

On the old host:

```
pg_dump -h localhost -U admin -d 'ai-project-manager' \
  --data-only --column-inserts --no-owner --no-acl \
  -t roles -t users -t github_accounts -t repositories \
  -t projects -t project_members -t project_repositories -t project_invites \
  -t agents -t kanban_boards -t kanban_columns -t kanban_tasks \
  -t kanban_task_comments -t user_api_tokens -t workspace_links \
  -f ~/aijoe-data.sql
```

Then `sed 's/INSERT INTO public\./INSERT INTO linode./g'` it into
`stage-data.sql` beside these files. `--column-inserts` matters twice over: it
survives a Postgres major-version gap that a custom-format dump does not, and
it makes the column renames a textual concern rather than a positional one.

## What it does

Three shape changes, the same ones `../2026-08-13-git-accounts-multi-provider.sql`
made in place:

- `github_accounts` → `git_accounts`, gaining `provider` (always `'github'`)
  and casting `githubUserId` int → `providerAccountId` varchar
- `repositories.githubAccountId` → `gitAccountId`
- `repositories.githubRepoId` int → `providerRepoId` varchar

And two reconciliations that only matter against a database the app has
already booted against:

- **Roles** are inserted `ON CONFLICT (key) DO NOTHING`, because `RolesService`
  seeds them with its own UUIDs. Every column that is a foreign key into
  `roles(id)` is then rewritten by matching on `key` — `users.roleId` and
  `project_invites.accessRoleId` today. The set is discovered from
  `pg_constraint`, not hardcoded.
- **Users** from the old host win, ids included. Keeping a freshly-registered
  row on the target instead would orphan every project, task and token that
  points at the old user id. The consequence is that a shared account's
  password becomes the old one.

Chat sessions, messages, tool calls, Slack workspaces and device
authorizations are deliberately left behind.

## Running it

`ENCRYPTION_KEY` on the target **must** already match the source. Git tokens
are AES-GCM sealed with it (`src/git/git.service.ts:365`) and a mismatch throws
on the auth tag rather than degrading quietly.

Back the target up first, then:

```
./migrate.sh "postgres://user:pass@host/db"
```

It is one transaction: it lands whole or not at all.

## Re-running it

Safe, and idempotent — but understand why. Step 2 deletes the target's users by
email, and `users` cascades to `projects`, `git_accounts`, `project_members`,
`workspace_links` and the rest, so a second run wipes the first run's data and
reloads it. Verified: counts are identical after one run and after two.

The consequence: **anything those users created on the target after a migration
is destroyed by a re-run.** Fine while iterating on a failed load, not fine once
people are using the app.

## Rehearsal

Verified twice locally before it ever touched the target — once against a
database built only from migrations, once against one seeded the way the
running app seeds it. Only the second caught the `project_invites.accessRoleId`
foreign key, which is the entire argument for rehearsing against the realistic
state rather than an empty one.

A third failure only showed up against the real target: `agents` carries fixed
string ids for the built-in three, seeded on boot, so the rehearsal seeds those
too now.
