CREATE SCHEMA IF NOT EXISTS linode;
CREATE TABLE linode.agents (

    id character varying NOT NULL,
    name character varying NOT NULL,
    description text NOT NULL,
    "systemPromptTemplate" text NOT NULL,
    "toolNames" jsonb NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "isBuiltIn" boolean DEFAULT false NOT NULL,
    "isDebugLogging" boolean DEFAULT false NOT NULL,
    "projectId" uuid,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL,
    model character varying
);
CREATE TABLE linode.github_accounts (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    "githubUserId" integer NOT NULL,
    username character varying NOT NULL,
    "avatarUrl" character varying,
    "accessTokenEncrypted" text NOT NULL,
    "tokenType" character varying,
    scope character varying,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);
CREATE TABLE linode.kanban_boards (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "projectId" uuid NOT NULL,
    name character varying NOT NULL,
    description text,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);
CREATE TABLE linode.kanban_columns (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "boardId" uuid NOT NULL,
    name character varying NOT NULL,
    "position" double precision NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);
CREATE TABLE linode.kanban_task_comments (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "taskId" uuid NOT NULL,
    "userId" uuid,
    content text NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL,
    "agentName" character varying
);
CREATE TABLE linode.kanban_tasks (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "boardId" uuid NOT NULL,
    "columnId" uuid NOT NULL,
    title character varying NOT NULL,
    description text,
    "position" double precision NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL,
    "parentTaskId" uuid,
    "assigneeUserId" uuid,
    "dueDate" date,
    "descriptionJson" jsonb,
    "technicalNotes" text,
    "technicalNotesJson" jsonb,
    reference character varying,
    branch character varying,
    "blockedByTaskId" uuid
);
CREATE TABLE linode.project_invites (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "projectId" uuid NOT NULL,
    token character varying NOT NULL,
    role character varying DEFAULT 'member'::character varying NOT NULL,
    note character varying,
    email character varying,
    "maxUses" integer,
    "useCount" integer DEFAULT 0 NOT NULL,
    "expiresAt" timestamp with time zone,
    "revokedAt" timestamp with time zone,
    "createdByUserId" uuid NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "accessRoleId" uuid
);
CREATE TABLE linode.project_members (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "projectId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    role character varying DEFAULT 'member'::character varying NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);
CREATE TABLE linode.project_repositories (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "projectId" uuid NOT NULL,
    "repositoryId" uuid NOT NULL,
    role character varying NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);
CREATE TABLE linode.projects (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    name character varying NOT NULL,
    description text,
    "avatarUrl" character varying,
    "repositoryMode" character varying,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL,
    "taskPrefix" character varying(16),
    "taskSequence" integer DEFAULT 0 NOT NULL
);
CREATE TABLE linode.repositories (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "githubAccountId" uuid NOT NULL,
    "githubRepoId" integer NOT NULL,
    name character varying NOT NULL,
    "fullName" character varying NOT NULL,
    description text,
    private boolean DEFAULT false NOT NULL,
    "htmlUrl" character varying NOT NULL,
    "cloneUrl" character varying,
    language character varying,
    "starsCount" integer DEFAULT 0 NOT NULL,
    "defaultBranch" character varying,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);
CREATE TABLE linode.roles (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    key character varying NOT NULL,
    name character varying NOT NULL,
    description character varying,
    permissions jsonb DEFAULT '[]'::jsonb NOT NULL,
    "isSystem" boolean DEFAULT false NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp without time zone DEFAULT now() NOT NULL
);
CREATE TABLE linode.user_api_tokens (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    name character varying NOT NULL,
    "tokenHash" character varying NOT NULL,
    "tokenPrefix" character varying NOT NULL,
    "lastUsedAt" timestamp with time zone,
    "revokedAt" timestamp with time zone,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);
CREATE TABLE linode.users (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    email character varying NOT NULL,
    "firstName" character varying NOT NULL,
    "lastName" character varying NOT NULL,
    "passwordHash" character varying NOT NULL,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL,
    "roleId" uuid
);
CREATE TABLE linode.workspace_links (

    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    "projectId" uuid NOT NULL,
    "workspacePath" character varying NOT NULL,
    "gitRemote" character varying,
    "hostLabel" character varying,
    "lastSeenAt" timestamp with time zone,
    "createdAt" timestamp without time zone DEFAULT now() NOT NULL
);