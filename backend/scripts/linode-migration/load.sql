-- Loads the Linode export into the current schema.
--
-- Generated, then rehearsed twice locally: once against a database built only
-- from migrations, and once against one seeded the way the running app seeds
-- it. The second run is the one that matters — it is what Render looks like.
--
-- Shape changes handled here, the same ones
-- scripts/2026-08-13-git-accounts-multi-provider.sql made in place:
--   github_accounts              -> git_accounts (+ provider, id cast to varchar)
--   repositories.githubAccountId -> gitAccountId
--   repositories.githubRepoId    -> providerRepoId (cast to varchar)
--
-- Single transaction: it lands whole or not at all.

BEGIN;

-- 1. Roles ------------------------------------------------------------------
-- `key` is unique and the app has already seeded these rows with its own
-- UUIDs, so Linode's ids cannot be inserted. Insert only what is missing;
-- every column pointing at roles(id) is rewritten by key further down.
INSERT INTO public.roles ("id", "key", "name", "description", "permissions", "isSystem", "createdAt", "updatedAt")
SELECT s."id", s."key", s."name", s."description", s."permissions", s."isSystem", s."createdAt", s."updatedAt" FROM linode.roles s
ON CONFLICT (key) DO NOTHING;


-- 2. Users ------------------------------------------------------------------
-- Linode's rows win, ids included. Keeping the freshly-registered Render row
-- would orphan every project, task and token pointing at the Linode user id.
-- Consequence: the password for a shared account becomes the Linode one.
DELETE FROM public.users WHERE email IN (SELECT email FROM linode.users);

INSERT INTO public.users ("id", "email", "firstName", "lastName", "passwordHash", "createdAt", "roleId")
SELECT s."id", s."email", s."firstName", s."lastName", s."passwordHash", s."createdAt", (SELECT pr.id FROM public.roles pr JOIN linode.roles lr ON lr.key = pr.key WHERE lr.id = s."roleId") FROM linode.users s;


-- 3. github_accounts -> git_accounts ----------------------------------------
-- providerAccountId is varchar now; githubUserId was an integer, so it needs
-- an explicit cast. provider is new and NOT NULL — every migrated row is a
-- GitHub one by definition.
INSERT INTO public.git_accounts
  (id, "userId", provider, "providerAccountId", username, "avatarUrl",
   "accessTokenEncrypted", "tokenType", scope, "createdAt")
SELECT id, "userId", 'github', "githubUserId"::varchar, username, "avatarUrl",
       "accessTokenEncrypted", "tokenType", scope, "createdAt"
FROM linode.github_accounts;


-- 4. Repositories -----------------------------------------------------------
INSERT INTO public.repositories ("id", "name", "fullName", "description", "private", "htmlUrl", "cloneUrl", "language", "starsCount", "defaultBranch", "createdAt", "updatedAt", "gitAccountId", "providerRepoId")
SELECT "id", "name", "fullName", "description", "private", "htmlUrl", "cloneUrl", "language", "starsCount", "defaultBranch", "createdAt", "updatedAt", "githubAccountId", "githubRepoId"::varchar
FROM linode.repositories;


-- 5. Everything else, in foreign-key order ----------------------------------

INSERT INTO public.projects ("id", "userId", "name", "description", "avatarUrl", "repositoryMode", "createdAt", "updatedAt", "taskPrefix", "taskSequence")
SELECT s."id", s."userId", s."name", s."description", s."avatarUrl", s."repositoryMode", s."createdAt", s."updatedAt", s."taskPrefix", s."taskSequence" FROM linode.projects s;

INSERT INTO public.project_members ("id", "projectId", "userId", "role", "createdAt")
SELECT s."id", s."projectId", s."userId", s."role", s."createdAt" FROM linode.project_members s;

INSERT INTO public.project_repositories ("id", "projectId", "repositoryId", "role", "createdAt")
SELECT s."id", s."projectId", s."repositoryId", s."role", s."createdAt" FROM linode.project_repositories s;

-- project_invites: accessRoleId remapped by role key.
INSERT INTO public.project_invites ("id", "projectId", "token", "role", "note", "email", "maxUses", "useCount", "expiresAt", "revokedAt", "createdByUserId", "createdAt", "accessRoleId")
SELECT s."id", s."projectId", s."token", s."role", s."note", s."email", s."maxUses", s."useCount", s."expiresAt", s."revokedAt", s."createdByUserId", s."createdAt", (SELECT pr.id FROM public.roles pr JOIN linode.roles lr ON lr.key = pr.key WHERE lr.id = s."accessRoleId") FROM linode.project_invites s;

-- agents: built-in rows carry fixed string ids ('project-assistant', ...) and
-- AgentsService.seedBuiltInAgents() rewrites them from code on every boot, so
-- the target's copies are already current and the source's still name the
-- removed explore_codebase tool. Skip the collisions; a project-scoped custom
-- agent would still come across.
INSERT INTO public.agents ("id", "name", "description", "systemPromptTemplate", "toolNames", "isActive", "isBuiltIn", "isDebugLogging", "projectId", "createdAt", "updatedAt", "model")
SELECT s."id", s."name", s."description", s."systemPromptTemplate", s."toolNames", s."isActive", s."isBuiltIn", s."isDebugLogging", s."projectId", s."createdAt", s."updatedAt", s."model" FROM linode.agents s
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.kanban_boards ("id", "projectId", "name", "description", "createdAt", "updatedAt")
SELECT s."id", s."projectId", s."name", s."description", s."createdAt", s."updatedAt" FROM linode.kanban_boards s;

INSERT INTO public.kanban_columns ("id", "boardId", "name", "position", "createdAt", "updatedAt")
SELECT s."id", s."boardId", s."name", s."position", s."createdAt", s."updatedAt" FROM linode.kanban_columns s;

INSERT INTO public.kanban_tasks ("id", "boardId", "columnId", "title", "description", "position", "createdAt", "updatedAt", "parentTaskId", "assigneeUserId", "dueDate", "descriptionJson", "technicalNotes", "technicalNotesJson", "reference", "branch", "blockedByTaskId")
SELECT s."id", s."boardId", s."columnId", s."title", s."description", s."position", s."createdAt", s."updatedAt", s."parentTaskId", s."assigneeUserId", s."dueDate", s."descriptionJson", s."technicalNotes", s."technicalNotesJson", s."reference", s."branch", s."blockedByTaskId" FROM linode.kanban_tasks s;

INSERT INTO public.kanban_task_comments ("id", "taskId", "userId", "content", "createdAt", "updatedAt", "agentName")
SELECT s."id", s."taskId", s."userId", s."content", s."createdAt", s."updatedAt", s."agentName" FROM linode.kanban_task_comments s;

INSERT INTO public.user_api_tokens ("id", "userId", "name", "tokenHash", "tokenPrefix", "lastUsedAt", "revokedAt", "createdAt")
SELECT s."id", s."userId", s."name", s."tokenHash", s."tokenPrefix", s."lastUsedAt", s."revokedAt", s."createdAt" FROM linode.user_api_tokens s;

INSERT INTO public.workspace_links ("id", "userId", "projectId", "workspacePath", "gitRemote", "hostLabel", "lastSeenAt", "createdAt")
SELECT s."id", s."userId", s."projectId", s."workspacePath", s."gitRemote", s."hostLabel", s."lastSeenAt", s."createdAt" FROM linode.workspace_links s;


COMMIT;
