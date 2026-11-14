const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("auth_token");
}

/**
 * The URL of a server-sent-events endpoint, token and all.
 *
 * `EventSource` cannot set an Authorization header, so a stream authenticates
 * from the query string instead — the shape the backend expects. Returns null
 * when there is no session to authenticate with, which is the caller's cue not
 * to open one.
 */
export function streamUrl(path: string): string | null {
  const token = getToken();
  if (!token) return null;
  return `${API_BASE}${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}

/** A non-2xx response, carrying its status for callers that branch on it. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...((options.headers as Record<string, string>) ?? {}),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  if (!(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
    });
  } catch {
    throw new Error(
      `Cannot reach the server at ${API_BASE}. Make sure the backend is running.`,
    );
  }

  if (res.status === 401) {
    let message = "Invalid email or password";
    try {
      const body = await res.json();
      if (body.message) {
        message = body.message;
      }
    } catch {
      // ignore parse errors
    }

    // Only redirect if user had a token (session expired), not on a fresh login
    if (typeof window !== "undefined" && token) {
      localStorage.removeItem("auth_token");
      localStorage.removeItem("auth_user");
      window.location.href = "/login";
    }
    throw new Error(message);
  }

  if (!res.ok) {
    let message = `Request failed with status ${res.status}`;
    try {
      const body = await res.json();
      if (body.message) {
        if (Array.isArray(body.message)) {
          message = body.message.join(", ");
        } else {
          message = body.message;
        }
      }
    } catch {
      // ignore parse errors
    }
    throw new ApiError(message, res.status);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return res.json();
}

/**
 * The modules a role can be granted. Kept in step with `backend/src/common/modules.ts`
 * — the backend is the authority, and `api.roles.modules()` returns the labels.
 */
export type ModuleKey =
  | "general_settings"
  | "project_context"
  | "chat"
  | "users"
  | "slack"
  | "kanban"
  | "documents"
  | "agent_connection";

export interface ModuleDefinition {
  key: ModuleKey;
  label: string;
  description: string;
}

export interface Role {
  id: string;
  key: string;
  name: string;
  description: string | null;
  permissions: ModuleKey[];
  isSystem: boolean;
  isSuperAdmin: boolean;
  userCount: number;
}

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  /** Hex background for the initials avatar; null until one is drawn. */
  avatarColor: string | null;
  roleId: string | null;
  roleKey: string | null;
  roleName: string | null;
  isSuperAdmin: boolean;
  /** Advisory — the server enforces these regardless of what the client holds. */
  permissions: ModuleKey[];
}

export interface AuthResponse {
  token: string;
  user: User;
}

export type GitProviderKey = "github" | "bitbucket";

export interface GitAccount {
  id: string;
  userId: string;
  provider: GitProviderKey;
  providerAccountId: string;
  username: string;
  avatarUrl: string | null;
  tokenType: string | null;
  createdAt: string;
  repositoryCount?: number;
}

export interface Repository {
  id: string;
  gitAccountId: string;
  providerRepoId: string;
  name: string;
  fullName: string;
  description: string | null;
  private: boolean;
  htmlUrl: string;
  cloneUrl: string | null;
  language: string | null;
  starsCount: number;
  defaultBranch: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  userId: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  repositoryMode: "single" | "dual" | null;
  createdAt: string;
  updatedAt: string;
}

export type ProjectRepositoryRole = "single" | "frontend" | "backend";

export interface ProjectRepository {
  id: string;
  projectId: string;
  repositoryId: string;
  role: ProjectRepositoryRole;
  repository: Repository;
  createdAt: string;
}

export interface SetProjectRepositoriesInput {
  mode: "single" | "dual";
  repositories: { role: ProjectRepositoryRole; repositoryId: string }[];
}

export type CloneJobStatus = "pending" | "cloning" | "cloned" | "failed";

export interface CloneJob {
  role: string;
  repositoryId: string;
  status: CloneJobStatus;
  log: string[];
  startTime: string | null;
  endTime: string | null;
  error: string | null;
}

export type CloneSessionStatus = "running" | "completed" | "failed" | "cancelled";

export interface CloneSession {
  projectId: string;
  status: CloneSessionStatus;
  jobs: CloneJob[];
  startTime: string;
  endTime: string | null;
  workspacePath: string;
}

export interface ChatSession {
  id: string;
  projectId: string;
  /**
   * The board whose cloned repositories the AI reads. Fixed for the life of
   * the session. Null only when that board was deleted — the backend then
   * refuses to stream in it.
   */
  boardId: string | null;
  title: string;
  source?: "web" | "slack" | "widget";
  slackChannelId?: string | null;
  slackThreadTs?: string | null;
  slackSessionEnded?: boolean;
  slackSessionExpiresAt?: string | null;
  agentId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Agent {
  id: string;
  name: string;
  description: string;
  isBuiltIn: boolean;
  projectId: string | null;
  toolNames: string[];
  systemPromptTemplate: string;
  isDebugLogging: boolean;
  model: string | null;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: "user" | "assistant";
  content: string;
  metadata?: {
    toolCalls?: { name: string; input: Record<string, unknown> }[];
    slackUserId?: string;
    slackUserName?: string;
    slackMessageTs?: string;
  } | null;
  createdAt: string;
}

export interface ContextDoc {
  docKey: string;
  path: string;
  content: string | null;
}

export interface FeatureSubModule {
  id: string;
  name: string;
  fileHints?: string[];
}

export interface ProjectFeature {
  id: string;
  name: string;
  subModules: FeatureSubModule[];
}

export interface PlanItem {
  featureId: string;
  featureName: string;
  subModuleId: string;
  subModuleName: string;
}

export interface ItemProgress {
  status: "pending" | "running" | "done" | "failed";
  docPath: string;
  attempts: number;
  error?: string;
  updatedAt: string;
}

export interface RollupProgress {
  status: "pending" | "running" | "done" | "failed";
  path: string;
  attempts: number;
  updatedAt: string;
}

export interface FeaturesProgress {
  status: "idle" | "planning" | "running" | "done" | "cancelled";
  runStartedAt: string;
  orderedPlan: PlanItem[];
  projectMemory: string;
  items: Record<string, ItemProgress>;
  featureRollups: Record<string, RollupProgress>;
  featuresHash: string;
}

export interface CreateProjectInput {
  name: string;
  description?: string;
  avatarUrl?: string;
}

export interface KanbanBoard {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KanbanColumn {
  id: string;
  boardId: string;
  name: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * A label a board defines for itself. Board-scoped, not project-scoped: two
 * boards each get their own vocabulary.
 */
export interface KanbanTag {
  id: string;
  boardId: string;
  name: string;
  /** Chip background as `#rrggbb`. The text on top is computed from it. */
  color: string;
  createdAt: string;
  updatedAt: string;
}

export interface KanbanTask {
  id: string;
  boardId: string;
  columnId: string;
  parentTaskId: string | null;
  /**
   * Human-readable id, unique within the project (APRAS-001). Null only for
   * tasks that predate references and have yet to be backfilled.
   */
  reference: string | null;
  /** Git branch the work for this task lives on. */
  branch: string | null;
  title: string;
  /** Lossy markdown rendering — what the AI and MCP tools read. */
  description: string | null;
  /**
   * The editor's block document. Preferred over `description` when present;
   * null when a markdown-only writer last touched the task.
   */
  descriptionJson: unknown[] | null;
  /**
   * The implementer-facing half of the ticket — paths, existing pieces, gotchas
   * — kept out of the description so the requirements stay stakeholder-readable.
   */
  technicalNotes: string | null;
  /** Block document for `technicalNotes`, same precedence as descriptionJson. */
  technicalNotesJson: unknown[] | null;
  /**
   * What has to be demonstrably true before the ticket is done — the checklist
   * a reviewer signs off against, kept out of the description so the
   * requirements and the test for them stay separate.
   */
  acceptanceCriteria: string | null;
  /** Block document for `acceptanceCriteria`, same precedence as the others. */
  acceptanceCriteriaJson: unknown[] | null;
  /**
   * Where an AI draft of this card has got to. `"drafting"` means the agent is
   * still writing it and the board should say so rather than show the raw note
   * as a title; `"failed"` means it stopped and the card is the ordinary one it
   * was filed as. Null for every card not waiting on a draft.
   */
  draftStatus: "drafting" | "failed" | null;
  /** Why the draft stopped. Null unless `draftStatus` is `"failed"`. */
  draftError: string | null;
  /** Deadline as a calendar day (YYYY-MM-DD), or null when there is none. */
  dueDate: string | null;
  /** The task that has to land first. Any task in the project, any board. */
  blockedByTaskId: string | null;
  /** Resolved from blockedByTaskId by the server; null when nothing blocks it. */
  blockedBy: {
    id: string;
    boardId: string;
    columnId: string;
    /** The blocker's column — what says whether it is done yet. */
    columnName: string;
    reference: string | null;
    title: string;
  } | null;
  /**
   * Everyone on the task, resolved and sorted by name by the server. Empty
   * when nobody is assigned — there is no null case, so a reader never has to
   * distinguish "unassigned" from "not loaded".
   */
  assignees: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    /** Hex background for the initials avatar; null until one is drawn. */
    avatarColor: string | null;
  }[];
  /**
   * The tags on this card, name and colour resolved by the server and sorted
   * by name. Empty when untagged — no null case, so a reader never has to tell
   * "untagged" from "not loaded".
   */
  tags: { id: string; name: string; color: string }[];
  /**
   * Who filed the ticket. Null for a card filed before this was recorded, or
   * by an account since deleted — the card survives either.
   */
  createdBy: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    avatarColor: string | null;
  } | null;
  /**
   * The MCP token an agent filed it through, when one did. Set alongside
   * `createdBy` rather than instead of it — the token belongs to somebody.
   */
  createdByAgentName: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  /** Number of direct subtasks. Present on board and subtask listings. */
  subtaskCount?: number;
  /** Number of comments. Present on board and subtask listings. */
  commentCount?: number;
  /**
   * Questions raised on the ticket that nobody has settled — comments of kind
   * `open_question` with no `resolvedAt`. Counted from the thread only; a
   * question mark in the description is not one. Present on board and subtask
   * listings.
   */
  openQuestionCount?: number;
}

/** One option in the "Blocked By" picker: every task in the project, flat. */
export interface ProjectTaskOption {
  id: string;
  boardId: string;
  boardName: string;
  columnId: string;
  columnName: string;
  parentTaskId: string | null;
  reference: string | null;
  title: string;
}

export interface KanbanBoardDetail extends KanbanBoard {
  columns: (KanbanColumn & { tasks: KanbanTask[] })[];
  /** Every tag the board defines, in name order — including unused ones. */
  tags: KanbanTag[];
}

/**
 * One card on the project-wide list.
 *
 * The three bodies and their three block documents are left off: a row renders
 * none of them and only ever asks whether a description exists, which is what
 * `hasDescription` answers. Across every card on every board that is most of
 * the payload.
 */
export type KanbanTaskSummary = Omit<
  KanbanTask,
  | "description"
  | "descriptionJson"
  | "technicalNotes"
  | "technicalNotesJson"
  | "acceptanceCriteria"
  | "acceptanceCriteriaJson"
> & {
  hasDescription: boolean;
};

/**
 * Either shape a task row is given. The board sends whole tasks; the project
 * list sends summaries. The row reads nothing that is not on both.
 */
export type TaskRowTask = KanbanTask | KanbanTaskSummary;

export interface KanbanOverviewBoard extends KanbanBoard {
  /** In `position` order — the board's own workflow, left to right. */
  columns: KanbanColumn[];
  /** Every tag the board defines, in name order. */
  tags: KanbanTag[];
  /** The board's linked repositories, in `position` order. */
  repositoryIds: string[];
}

/** The most repositories one board may link; mirrors the backend DTO. */
export const MAX_BOARD_REPOSITORIES = 20;

/**
 * One repository linked to a board. A board links any number of them, with no
 * roles — `position` is only their order. The repository carries no git
 * account, so no token ever rides along.
 */
export interface BoardRepository {
  id: string;
  boardId: string;
  repositoryId: string;
  position: number;
  createdAt: string;
  repository: Repository;
}

/** `none` when the board has never been cloned, or its clone was deleted. */
export type BoardCloneStatus = CloneSessionStatus | "none";

/** One linked repository inside a board clone. */
export interface BoardCloneRepo {
  repositoryId: string;
  fullName: string;
  /** The folder under the board workspace this repository is cloned into. */
  folder: string;
  status: CloneJobStatus;
  error: string | null;
  /** The branch checked out after a successful clone. */
  branch: string | null;
}

/**
 * A board's clone, as `GET .../clone/status` returns it. Log lines are not
 * here; they only arrive over the stream.
 */
export interface BoardCloneState {
  boardId: string;
  status: BoardCloneStatus;
  /** True when at least one repository folder is on disk. */
  existsOnDisk: boolean;
  startTime: string | null;
  endTime: string | null;
  repos: BoardCloneRepo[];
}

/** The frames `GET .../clone/stream` sends; `type` is also the SSE event name. */
export type BoardCloneEvent =
  | { type: "log"; folder: string; line: string }
  | {
      type: "repo-status";
      folder: string;
      repositoryId: string;
      status: CloneJobStatus;
      error: string | null;
    }
  | { type: "session-status"; status: CloneSessionStatus }
  | { type: "done"; status: CloneSessionStatus };

/**
 * A whole project's kanban in one payload. Tasks are flat rather than nested
 * inside their column: this screen groups them five other ways too.
 */
export interface KanbanOverview {
  boards: KanbanOverviewBoard[];
  /** Top-level cards only. Subtasks are counted on their parent, not sent. */
  tasks: KanbanTaskSummary[];
}

/** What a transfer actually did, as opposed to what the dialog forecast. */
export interface KanbanTransferResult {
  task: KanbanTask;
  /** Tag names re-applied from the destination board's own vocabulary. */
  tagsMatched: string[];
  /** Tag names the destination board does not define, so they were dropped. */
  tagsDropped: string[];
  subtasksMoved: number;
}

/** `error` marks a note the AI left about why it could not answer. */
export type KanbanCommentKind = "message" | "error" | "open_question";

/**
 * Something a drafted spec could not settle. Posted to the new card as its own
 * comment thread rather than written into any of the bodies.
 */
export interface DraftOpenQuestion {
  question: string;
  blocks: string;
  recommendation: string;
}

export interface KanbanComment {
  id: string;
  taskId: string;
  /** The comment this one answers, or null when it opens a thread. */
  parentCommentId: string | null;
  /** The comment that opened the thread — itself, for a top-level comment. */
  rootCommentId: string | null;
  /** 0 opens a thread, 1 answers one. The server refuses anything deeper. */
  depth: number;
  userId: string | null;
  /** Set when the comment came from an agent: the name of the MCP token used. */
  agentName: string | null;
  /** Markdown. The canonical body — this is what the AI and MCP tools read. */
  content: string;
  /** The BlockNote block tree behind the markdown, when one was stored. */
  contentJson: unknown[] | null;
  kind: KanbanCommentKind;
  /** When the author last edited it, or null if they never did. */
  editedAt: string | null;
  /** When an open question was settled, or null while it is still open. */
  resolvedAt: string | null;
  resolvedByUserId: string | null;
  /** What the thread was taken to have agreed. Null until resolved. */
  resolution: string | null;
  createdAt: string;
  updatedAt: string;
  user: {
    id: string;
    firstName: string;
    lastName: string;
    /** Hex background for the initials avatar; null until one is drawn. */
    avatarColor: string | null;
  } | null;
}

/** What a notice in the inbox is about. The bell's headline switches on it. */
export type AppNotificationType =
  | "comment_mention"
  | "comment_reply"
  | "task_assigned"
  | "task_status_changed";

/** One notice in the sidebar inbox. */
export interface AppNotification {
  id: string;
  type: AppNotificationType;
  projectId: string;
  boardId: string;
  taskId: string;
  /**
   * The comment the notice is about — the one that named you, or the reply
   * that answered you. Null for the kinds that are not about a comment, and
   * null once the comment it pointed at is deleted.
   */
  commentId: string | null;
  actorName: string;
  taskReference: string | null;
  taskTitle: string;
  /** A detail line whose meaning depends on `type` — the comment's lead-in,
   * the card's column, or `From → To`. Rendered as plain text either way. */
  excerpt: string;
  readAt: string | null;
  createdAt: string;
}

/**
 * One recorded server failure, for the Super Admin log at `/admin/logs`.
 *
 * Only 5xx failures are recorded — a deliberate 4xx is a working validation.
 * `stack` is absent from list rows and present only on a single fetch, because
 * a stack is kilobytes and the list shows fifty at a time.
 */
export interface ErrorLogEntry {
  id: string;
  status: number;
  method: string;
  /** Path with query string, as the client sent it. */
  path: string;
  /** The exception's class name: `TypeError`, `QueryFailedError`. */
  name: string;
  message: string;
  stack?: string | null;
  userId: string | null;
  userEmail: string | null;
  createdAt: string;
}

/**
 * Whether a task has been indexed for semantic search. Indexing is manual, so
 * `isStale` is how a task edited after indexing announces itself rather than
 * being silently re-embedded.
 */
export interface TaskEmbeddingState {
  status: "processing" | "ready" | "failed";
  chunkCount: number;
  embeddedAt: string | null;
  isStale: boolean;
  error: string | null;
}

export interface KanbanTaskDetail {
  task: KanbanTask;
  comments: KanbanComment[];
  subtasks: KanbanTask[];
  /** Parent chain, root-first, for the modal breadcrumb. */
  ancestors: { id: string; title: string }[];
  /** Null when the task has never been indexed. */
  embedding: TaskEmbeddingState | null;
  /**
   * Whether an AI reply is in flight for this task right now, so a reader who
   * opens the card mid-run sees the answer is coming rather than an empty wait.
   */
  aiReplyRunning: boolean;
  /**
   * The thread the in-flight answer is bound for, so the spinner appears where
   * the reply will. Null when nothing is running.
   */
  aiReplyThreadId: string | null;
}

/** A pending request from a CLI/editor to be granted an account token. */
export interface DeviceAuthRequest {
  userCode: string;
  status: "pending" | "approved" | "denied" | "claimed";
  hostLabel: string | null;
  workspacePath: string | null;
  clientLabel: string | null;
  requestedAt: string;
  expiresAt: string;
}

export interface AccountToken {
  id: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

/** A working directory on someone's machine, bound to this project. */
export interface WorkspaceLink {
  id: string;
  workspacePath: string;
  gitRemote: string | null;
  hostLabel: string | null;
  lastSeenAt: string | null;
  createdAt: string;
  userId: string;
  userEmail: string | null;
  isMine: boolean;
}

export type ProjectMemberRole = "owner" | "member";

export interface ProjectMember {
  id: string;
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  /** Hex background for the initials avatar; null until one is drawn. */
  avatarColor: string | null;
  role: ProjectMemberRole;
  joinedAt: string;
  /** Account-wide role — this is what decides module access. */
  globalRoleId: string | null;
  globalRoleKey: string | null;
  globalRoleName: string | null;
}

// Documents -------------------------------------------------------------
//
// A document is private to its owner until shared. `accessLevel` is the
// effective level the current user has: 'owner' (full — edit, delete, share),
// 'edit', or 'view'. Sharing never grants delete.

export type DocumentAccessLevel = "owner" | "edit" | "view";
export type ShareRole = "view" | "edit";

export interface DocumentOwner {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  /** Hex background for the initials avatar; null until one is drawn. */
  avatarColor: string | null;
}

export interface DocumentFolder {
  id: string;
  projectId: string;
  ownerUserId: string;
  name: string;
  owner: DocumentOwner | null;
  accessLevel: DocumentAccessLevel;
  createdAt: string;
  updatedAt: string;
}

export interface Document {
  id: string;
  projectId: string;
  folderId: string | null;
  ownerUserId: string;
  title: string;
  owner: DocumentOwner | null;
  accessLevel: DocumentAccessLevel;
  createdAt: string;
  updatedAt: string;
}

/** A document with its body: the markdown and the BlockNote block tree. */
export interface DocumentDetail extends Document {
  /** Lossy markdown, rebuilt by the backend — what the AI and MCP tools read. */
  content: string | null;
  /** The BlockNote block tree; a line comment anchors on a block id. */
  contentJson: unknown[];
  /** The body's version; bumped by one on every body write. */
  version: number;
  /** Each block's version by id — sent back as a save's expectedVersion. */
  blockVersions: Record<string, number>;
}

/** One change in a partial body save; see document-blocks.ts. */
export type DocumentBlockOp =
  | {
      op: "upsert";
      id: string;
      parentId: string | null;
      afterId: string | null;
      type: string;
      props?: Record<string, unknown>;
      content?: unknown;
      expectedVersion: number | null;
    }
  | { op: "delete"; id: string; expectedVersion: number };

export interface SaveDocumentBlocksResult {
  version: number;
  /** New versions of the blocks the save wrote, by id. */
  blockVersions: Record<string, number>;
  /** Ids the save deleted, nested blocks included. */
  deleted: string[];
  updatedAt: string;
  /**
   * Blocks whose props the server changed while saving (a pasted base64 image
   * moved into file storage, say), by id, with each one's new full props.
   */
  rewritten?: Record<string, Record<string, unknown>>;
}

/** One entry in a document's history, newest first; numbers skip. */
export interface DocumentVersionSummary {
  version: number;
  savedAt: string;
  user: DocumentOwner | null;
  added: number;
  edited: number;
  moved: number;
  deleted: number;
}

/** The whole body as it was at one version. */
export interface DocumentVersion {
  version: number;
  contentJson: unknown[];
  content: string;
}

/** A block as a version diff reports it: no children. */
export interface DocumentVersionBlock {
  id: string;
  type: string;
  props: Record<string, unknown>;
  content?: unknown;
}

/** What changed between two versions of a body. */
export interface DocumentVersionDiff {
  from: number;
  to: number;
  added: DocumentVersionBlock[];
  removed: DocumentVersionBlock[];
  edited: { before: DocumentVersionBlock; after: DocumentVersionBlock }[];
  /** Ids of blocks that only changed place. */
  moved: string[];
}

export interface DocumentShare {
  id: string;
  userId: string;
  role: ShareRole;
  user: DocumentOwner;
}

export type ProjectInviteStatus = "active" | "revoked" | "expired" | "used_up";

export interface ProjectInvite {
  id: string;
  token: string;
  /** Full shareable link, built by the backend from FRONTEND_URL. */
  url: string;
  role: ProjectMemberRole;
  /** Access role a new account gets. Null means the Developer default. */
  accessRoleId: string | null;
  accessRoleName: string | null;
  note: string | null;
  email: string | null;
  maxUses: number | null;
  useCount: number;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  status: ProjectInviteStatus;
}

export interface CreateInviteInput {
  role?: ProjectMemberRole;
  accessRoleId?: string;
  note?: string;
  email?: string;
  maxUses?: number;
  expiresInDays?: number;
}

export interface PublicInvite {
  token: string;
  role: ProjectMemberRole;
  accessRoleName: string | null;
  email: string | null;
  project: { id: string; name: string; avatarUrl: string | null };
  invitedBy: { firstName: string; lastName: string } | null;
  expiresAt: string | null;
}

export interface AcceptInviteResponse extends AuthResponse {
  projectId: string;
}

export interface SlackWorkspace {
  id: string;
  userId: string;
  teamId: string;
  teamName: string;
  botUserId: string;
  scopes: string[];
  isActive: boolean;
  createdAt: string;
}

/**
 * Why the Slack Notification card looks the way it does.
 *
 * `unmatched` and `unavailable` are separate on purpose: the first means Slack
 * answered and this email is not in the workspace (the person links manually);
 * the second means the bot token predates the `users:read.email` scope so no
 * lookup is possible (a Super Admin reconnects the workspace).
 */
export type SlackNotificationState =
  | "linked"
  | "matched"
  | "unmatched"
  | "unavailable"
  | "no_workspace";

export interface SlackNotificationStatus {
  state: SlackNotificationState;
  dmEnabled: boolean;
  accountEmail: string;
  slackEmail: string | null;
  slackUserName: string | null;
  teamNames: string[];
}

/**
 * The largest file `api.uploadFile` will get through. Matches MAX_UPLOAD_BYTES
 * on the uploads service, which is the authority — this is here so a file
 * that is too big can be named before it is sent rather than after.
 */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export const api = {
  getApiBase() {
    return API_BASE;
  },

  /** Stores an editor attachment and returns the URL to embed. */
  uploadFile(file: File) {
    const body = new FormData();
    body.append("file", file);
    return request<{ url: string; name: string }>("/api/uploads", {
      method: "POST",
      body,
    });
  },

  auth: {
    /** `rememberMe` asks for a 30-day session instead of the usual 8 days. */
    login(email: string, password: string, rememberMe = false) {
      return request<AuthResponse>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password, rememberMe }),
      });
    },
    /** Re-reads the session, so a role change reaches an already-open tab. */
    me() {
      return request<User>("/api/auth/me");
    },
  },

  roles: {
    list() {
      return request<Role[]>("/api/roles");
    },
    modules() {
      return request<ModuleDefinition[]>("/api/roles/modules");
    },
    updatePermissions(roleId: string, permissions: ModuleKey[]) {
      return request<Role>(`/api/roles/${roleId}/permissions`, {
        method: "PATCH",
        body: JSON.stringify({ permissions }),
      });
    },
    assign(userId: string, roleId: string) {
      return request<void>(`/api/roles/assign/${userId}`, {
        method: "PATCH",
        body: JSON.stringify({ roleId }),
      });
    },
  },

  agents: {
    list() {
      return request<Agent[]>("/api/agents");
    },
    get(id: string) {
      return request<Agent>(`/api/agents/${id}`);
    },
    toggleDebugLogging(id: string, enabled: boolean) {
      return request<Agent>(`/api/agents/${id}/debug-logging`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      });
    },
  },

  git: {
    getAccounts() {
      return request<GitAccount[]>("/api/git/accounts");
    },

    connectGitHubToken(token: string) {
      return request<GitAccount>("/api/git/accounts/github/token", {
        method: "POST",
        body: JSON.stringify({ token }),
      });
    },

    connectBitbucketApiToken(email: string, apiToken: string) {
      return request<GitAccount>("/api/git/accounts/bitbucket/api-token", {
        method: "POST",
        body: JSON.stringify({ email, apiToken }),
      });
    },

    disconnectAccount(accountId: string) {
      return request<void>(`/api/git/accounts/${accountId}`, {
        method: "DELETE",
      });
    },

    getRepositories(accountId: string) {
      return request<Repository[]>(
        `/api/git/accounts/${accountId}/repositories`,
      );
    },

    syncRepositories(accountId: string) {
      return request<Repository[]>(`/api/git/accounts/${accountId}/sync`, {
        method: "POST",
      });
    },
  },

  projects: {
    list() {
      return request<Project[]>("/api/projects");
    },

    get(id: string) {
      return request<Project>(`/api/projects/${id}`);
    },

    create(data: CreateProjectInput) {
      return request<Project>("/api/projects", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },

    update(id: string, data: Partial<CreateProjectInput>) {
      return request<Project>(`/api/projects/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      });
    },

    remove(id: string) {
      return request<void>(`/api/projects/${id}`, { method: "DELETE" });
    },

    getRepositories(id: string) {
      return request<ProjectRepository[]>(`/api/projects/${id}/repositories`);
    },

    setRepositories(id: string, data: SetProjectRepositoriesInput) {
      return request<ProjectRepository[]>(`/api/projects/${id}/repositories`, {
        method: "PUT",
        body: JSON.stringify(data),
      });
    },

    clearRepositories(id: string) {
      return request<void>(`/api/projects/${id}/repositories`, {
        method: "DELETE",
      });
    },

    clone(id: string) {
      return request<CloneSession>(`/api/projects/${id}/clone`, {
        method: "POST",
      });
    },

    getCloneStatus(id: string) {
      return request<CloneSession | null>(`/api/projects/${id}/clone/status`);
    },

    cancelClone(id: string) {
      return request<{ cancelled: boolean }>(
        `/api/projects/${id}/clone/cancel`,
        { method: "POST" },
      );
    },

    getCloneStreamUrl(id: string): string {
      const token = getToken();
      return `${API_BASE}/api/projects/${id}/clone/stream?token=${encodeURIComponent(token ?? "")}`;
    },

    // Chat
    // `source: "widget"` keeps the conversation out of the chat page's history
    // sidebar — the backend filters those rows out of listChatSessions.
    // `boardId` is required: the AI works in that board's cloned repositories,
    // and the backend 404s a board that is not in this project.
    createChatSession(
      projectId: string,
      boardId: string,
      title: string,
      agentId?: string,
      source?: "web" | "widget",
    ) {
      return request<ChatSession>(
        `/api/projects/${projectId}/chat/sessions`,
        {
          method: "POST",
          body: JSON.stringify({ boardId, title, agentId, source }),
        },
      );
    },

    updateChatSessionAgent(
      projectId: string,
      sessionId: string,
      agentId: string,
    ) {
      return request<ChatSession>(
        `/api/projects/${projectId}/chat/sessions/${sessionId}`,
        { method: "PATCH", body: JSON.stringify({ agentId }) },
      );
    },

    listAgents(projectId: string) {
      return request<Agent[]>(`/api/projects/${projectId}/chat/agents`);
    },

    /**
     * `boardId` narrows to one board; `null` lists the sessions whose board
     * was deleted (read-only history).
     */
    listChatSessions(projectId: string, boardId?: string | null) {
      const qs =
        boardId === null
          ? "?boardId=none"
          : boardId
            ? `?boardId=${encodeURIComponent(boardId)}`
            : "";
      return request<ChatSession[]>(
        `/api/projects/${projectId}/chat/sessions${qs}`,
      );
    },

    getChatSession(projectId: string, sessionId: string) {
      return request<ChatSession & { messages: ChatMessage[] }>(
        `/api/projects/${projectId}/chat/sessions/${sessionId}`,
      );
    },

    // `pageContext` is what the user currently has open. Only the pathname and
    // taskId travel; the backend resolves them to real board/task/document
    // names itself, so the client can't name something it can't access.
    getChatStreamUrl(
      projectId: string,
      sessionId: string,
      message: string,
      pageContext?: { path: string; taskId?: string | null },
    ): string {
      const token = getToken();
      const params = new URLSearchParams({
        sessionId,
        message,
        token: token ?? "",
      });
      if (pageContext?.path) params.set("path", pageContext.path);
      if (pageContext?.taskId) params.set("taskId", pageContext.taskId);
      return `${API_BASE}/api/projects/${projectId}/chat/stream?${params.toString()}`;
    },

    // Writes under the board's workspace; 400 when the board has no clone.
    saveFile(
      projectId: string,
      boardId: string,
      filePath: string,
      content: string,
    ) {
      return request<{ path: string }>(
        `/api/projects/${projectId}/files`,
        {
          method: "POST",
          body: JSON.stringify({ boardId, path: filePath, content }),
        },
      );
    },

    getContextDoc(projectId: string, docKey: string) {
      return request<ContextDoc>(
        `/api/projects/${projectId}/context/${docKey}`,
      );
    },

    getContextStreamUrl(projectId: string, docKey: string): string {
      const token = getToken();
      const params = new URLSearchParams({ token: token ?? "" });
      return `${API_BASE}/api/projects/${projectId}/context/${docKey}/stream?${params.toString()}`;
    },

    getFeatures(projectId: string) {
      return request<{ features: ProjectFeature[] }>(
        `/api/projects/${projectId}/features`,
      );
    },

    getFeaturesDiscoverStreamUrl(projectId: string): string {
      const token = getToken();
      const params = new URLSearchParams({ token: token ?? "" });
      return `${API_BASE}/api/projects/${projectId}/features/discover/stream?${params.toString()}`;
    },

    getDocumentProgress(projectId: string) {
      return request<FeaturesProgress>(
        `/api/projects/${projectId}/features/document/progress`,
      );
    },

    startDocumentation(projectId: string) {
      return request<{ result: string }>(
        `/api/projects/${projectId}/features/document/start`,
        { method: "POST" },
      );
    },

    cancelDocumentation(projectId: string) {
      return request<{ result: string }>(
        `/api/projects/${projectId}/features/document/cancel`,
        { method: "POST" },
      );
    },

    getFeatureDoc(projectId: string, relPath: string) {
      const params = new URLSearchParams({ path: relPath });
      return request<{ content: string; path: string } | null>(
        `/api/projects/${projectId}/features/document/doc?${params.toString()}`,
      );
    },

    // Kanban
    listKanbanBoards(projectId: string) {
      return request<KanbanBoard[]>(`/api/projects/${projectId}/kanban/boards`);
    },

    createKanbanBoard(
      projectId: string,
      data: { name: string; description?: string },
    ) {
      return request<KanbanBoard>(`/api/projects/${projectId}/kanban/boards`, {
        method: "POST",
        body: JSON.stringify(data),
      });
    },

    getKanbanBoard(projectId: string, boardId: string) {
      return request<KanbanBoardDetail>(
        `/api/projects/${projectId}/kanban/boards/${boardId}`,
      );
    },

    /** Every task in the project, across every board — the blocker picker. */
    listProjectTasks(projectId: string) {
      return request<ProjectTaskOption[]>(
        `/api/projects/${projectId}/kanban/tasks`,
      );
    },

    /**
     * The whole project's kanban in one request — every board with its columns
     * and tags, and every top-level card across all of them. What the kanban
     * home reads instead of one board request per board.
     */
    getKanbanOverview(projectId: string) {
      return request<KanbanOverview>(
        `/api/projects/${projectId}/kanban/overview`,
      );
    },

    updateKanbanBoard(
      projectId: string,
      boardId: string,
      data: { name?: string; description?: string },
    ) {
      return request<KanbanBoard>(
        `/api/projects/${projectId}/kanban/boards/${boardId}`,
        { method: "PATCH", body: JSON.stringify(data) },
      );
    },

    removeKanbanBoard(projectId: string, boardId: string) {
      return request<void>(
        `/api/projects/${projectId}/kanban/boards/${boardId}`,
        { method: "DELETE" },
      );
    },

    /** Any project member may read a board's repositories. */
    getBoardRepositories(projectId: string, boardId: string) {
      return request<BoardRepository[]>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/repositories`,
      );
    },

    /**
     * Replaces the board's whole set; the array order becomes `position`, and
     * an empty array unlinks everything. Owner-only — anyone else gets a 403.
     */
    setBoardRepositories(
      projectId: string,
      boardId: string,
      repositoryIds: string[],
    ) {
      return request<BoardRepository[]>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/repositories`,
        { method: "PUT", body: JSON.stringify({ repositoryIds }) },
      );
    },

    /**
     * Starts a fresh clone of every repository the board links, replacing
     * any clone already on disk. Owner-only; 400 when it links none. Returns
     * once the clone has started — progress comes over the stream.
     */
    startBoardClone(projectId: string, boardId: string) {
      return request<BoardCloneState>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/clone`,
        { method: "POST" },
      );
    },

    /** Any project member may read a board's clone status. */
    getBoardCloneStatus(projectId: string, boardId: string) {
      return request<BoardCloneState>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/clone/status`,
      );
    },

    /** Owner-only. `cancelled` is false when nothing was running. */
    cancelBoardClone(projectId: string, boardId: string) {
      return request<{ cancelled: boolean }>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/clone/cancel`,
        { method: "POST" },
      );
    },

    /**
     * The board clone's SSE stream. The token rides in the query string
     * because the stream is read without an Authorization header. It replays
     * the current state on connect, then stays open across later clones.
     */
    getBoardCloneStreamUrl(projectId: string, boardId: string): string {
      const token = getToken();
      return `${API_BASE}/api/projects/${projectId}/kanban/boards/${boardId}/clone/stream?token=${encodeURIComponent(token ?? "")}`;
    },

    createKanbanColumn(
      projectId: string,
      boardId: string,
      data: { name: string; position?: number },
    ) {
      return request<KanbanColumn>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/columns`,
        { method: "POST", body: JSON.stringify(data) },
      );
    },

    updateKanbanColumn(
      projectId: string,
      boardId: string,
      columnId: string,
      data: { name?: string; position?: number },
    ) {
      return request<KanbanColumn>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/columns/${columnId}`,
        { method: "PATCH", body: JSON.stringify(data) },
      );
    },

    removeKanbanColumn(projectId: string, boardId: string, columnId: string) {
      return request<void>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/columns/${columnId}`,
        { method: "DELETE" },
      );
    },

    /**
     * The board's tags on their own. `getKanbanBoard` already carries them, so
     * this is for the Manage Tags dialog refreshing its list after an edit
     * without pulling every column and card down with it.
     */
    listKanbanTags(projectId: string, boardId: string) {
      return request<KanbanTag[]>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tags`,
      );
    },

    createKanbanTag(
      projectId: string,
      boardId: string,
      data: { name: string; color: string },
    ) {
      return request<KanbanTag>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tags`,
        { method: "POST", body: JSON.stringify(data) },
      );
    },

    updateKanbanTag(
      projectId: string,
      boardId: string,
      tagId: string,
      data: { name?: string; color?: string },
    ) {
      return request<KanbanTag>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tags/${tagId}`,
        { method: "PATCH", body: JSON.stringify(data) },
      );
    },

    /** Also takes the tag off every card that wore it — see the service. */
    removeKanbanTag(projectId: string, boardId: string, tagId: string) {
      return request<void>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tags/${tagId}`,
        { method: "DELETE" },
      );
    },

    /**
     * Files a card from a note and returns it immediately; the agent writes it
     * in the background. The card comes back with `draftStatus: "drafting"`,
     * and the board's event stream carries the finished version.
     */
    createDraftedKanbanTask(
      projectId: string,
      boardId: string,
      data: {
        columnId: string;
        brief: string;
        attachments?: { url: string; name: string }[];
      },
    ) {
      return request<KanbanTask>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/task-draft`,
        { method: "POST", body: JSON.stringify(data) },
      );
    },

    /** Clears a failed draft's banner, leaving an ordinary card. */
    dismissKanbanDraftError(
      projectId: string,
      boardId: string,
      taskId: string,
    ) {
      return request<KanbanTask>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}/draft-error`,
        { method: "PATCH" },
      );
    },

    /**
     * Settles an open question from what its thread agreed: writes the decision
     * into the card and closes the question. Rejects when the thread has not
     * actually decided anything, leaving the question open.
     */
    resolveOpenQuestion(
      projectId: string,
      boardId: string,
      taskId: string,
      commentId: string,
    ) {
      return request<{ task: KanbanTask; comment: KanbanComment }>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}/comments/${commentId}/resolve`,
        { method: "POST" },
      );
    },

    createKanbanTask(
      projectId: string,
      boardId: string,
      data: {
        columnId: string;
        parentTaskId?: string;
        title: string;
        description?: string;
        descriptionJson?: unknown[];
        technicalNotes?: string;
        technicalNotesJson?: unknown[];
        acceptanceCriteria?: string;
        acceptanceCriteriaJson?: unknown[];
        /** Plain git branch name; null clears it. */
        branch?: string | null;
        /** Task that must land first; null clears the dependency. */
        blockedByTaskId?: string | null;
        /** Tags defined on this board. Omit to create the card untagged. */
        tagIds?: string[];
        position?: number;
        /**
         * Raised as comment threads in the same call, so the card never exists
         * for a moment without the questions it was filed with.
         */
        openQuestions?: DraftOpenQuestion[];
      },
    ) {
      return request<KanbanTask>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks`,
        { method: "POST", body: JSON.stringify(data) },
      );
    },

    updateKanbanTask(
      projectId: string,
      boardId: string,
      taskId: string,
      data: {
        title?: string;
        description?: string;
        descriptionJson?: unknown[];
        technicalNotes?: string;
        technicalNotesJson?: unknown[];
        acceptanceCriteria?: string;
        acceptanceCriteriaJson?: unknown[];
        /** Plain git branch name; null clears it. */
        branch?: string | null;
        /** Omit to leave the assignees alone; an empty array clears them. */
        assigneeUserIds?: string[];
        /** YYYY-MM-DD; null clears the deadline. */
        dueDate?: string | null;
        /** Task that must land first; null clears the dependency. */
        blockedByTaskId?: string | null;
        /** Omit to leave the tags alone; an empty array clears them. */
        tagIds?: string[];
      },
    ) {
      return request<KanbanTask>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}`,
        { method: "PATCH", body: JSON.stringify(data) },
      );
    },

    moveKanbanTask(
      projectId: string,
      boardId: string,
      taskId: string,
      data: { columnId: string; position: number },
    ) {
      return request<KanbanTask>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}/move`,
        { method: "PATCH", body: JSON.stringify(data) },
      );
    },

    /**
     * Moves a card to a different board in the same project. `boardId` is the
     * board it is on now — a separate call from `moveKanbanTask`, which only
     * ever reorders a card within the board it already lives on.
     */
    transferKanbanTask(
      projectId: string,
      boardId: string,
      taskId: string,
      data: {
        toBoardId: string;
        toColumnId: string;
        /** What happens to tags the destination board does not define. */
        tagMode?: "match" | "drop";
      },
    ) {
      return request<KanbanTransferResult>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}/transfer`,
        { method: "PATCH", body: JSON.stringify(data) },
      );
    },

    removeKanbanTask(projectId: string, boardId: string, taskId: string) {
      return request<void>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}`,
        { method: "DELETE" },
      );
    },

    /**
     * The short link for a task, minted on first use and stable after that.
     * Deliberately takes no URL — the server decides where the code points,
     * so a client cannot mint a link to somewhere else on our domain.
     */
    createTaskShareLink(projectId: string, boardId: string, taskId: string) {
      return request<{ code: string; url: string }>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}/share-link`,
        { method: "POST" },
      );
    },

    getKanbanTask(projectId: string, boardId: string, taskId: string) {
      return request<KanbanTaskDetail>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}`,
      );
    },

    /**
     * Index a task for semantic search. Runs to completion server-side, so the
     * response is the final state — there is nothing to poll.
     */
    embedKanbanTask(projectId: string, boardId: string, taskId: string) {
      return request<TaskEmbeddingState>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}/embed`,
        { method: "POST" },
      );
    },

    createKanbanComment(
      projectId: string,
      boardId: string,
      taskId: string,
      data: {
        content: string;
        contentJson?: unknown[];
        /** Omitted for a new thread; the comment being answered otherwise. */
        parentCommentId?: string;
      },
    ) {
      return request<KanbanComment>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}/comments`,
        { method: "POST", body: JSON.stringify(data) },
      );
    },

    /**
     * Asks the AI to answer the newest comment on the task, which has to
     * mention `@ai`. Resolves as soon as the run is accepted — the answer, or
     * the reason there isn't one, arrives on the board's event stream instead.
     */
    requestKanbanAiReply(projectId: string, boardId: string, taskId: string) {
      return request<{ started: true }>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}/ai-reply`,
        { method: "POST" },
      );
    },

    updateKanbanComment(
      projectId: string,
      boardId: string,
      taskId: string,
      commentId: string,
      data: { content: string; contentJson?: unknown[] },
    ) {
      return request<KanbanComment>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}/comments/${commentId}`,
        { method: "PATCH", body: JSON.stringify(data) },
      );
    },

    listKanbanComments(
      projectId: string,
      boardId: string,
      taskId: string,
    ) {
      return request<KanbanComment[]>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}/comments`,
      );
    },

    removeKanbanComment(
      projectId: string,
      boardId: string,
      taskId: string,
      commentId: string,
    ) {
      return request<void>(
        `/api/projects/${projectId}/kanban/boards/${boardId}/tasks/${taskId}/comments/${commentId}`,
        { method: "DELETE" },
      );
    },

    // MCP
    mcp: {
      getTokens(projectId: string) {
        return request<Array<{
          id: string;
          name: string;
          tokenPrefix: string;
          lastUsedAt: string | null;
          createdAt: string;
        }>>(`/api/projects/${projectId}/mcp/tokens`);
      },
      createToken(projectId: string, name: string) {
        return request<{
          id: string;
          name: string;
          token: string;
          createdAt: string;
        }>(`/api/projects/${projectId}/mcp/tokens`, {
          method: "POST",
          body: JSON.stringify({ name }),
        });
      },
      revokeToken(projectId: string, tokenId: string) {
        return request<void>(
          `/api/projects/${projectId}/mcp/tokens/${tokenId}`,
          { method: "DELETE" },
        );
      },

      /**
       * Account tokens reach every project you belong to, so they live outside
       * any single project — unlike the project-scoped ones above, which are
       * deprecated.
       */
      getAccountTokens() {
        return request<AccountToken[]>("/api/mcp/tokens");
      },
      createAccountToken(name: string) {
        return request<{
          id: string;
          name: string;
          /** Returned exactly once, at creation. */
          token: string;
          createdAt: string;
        }>("/api/mcp/tokens", {
          method: "POST",
          body: JSON.stringify({ name }),
        });
      },
      revokeAccountToken(tokenId: string) {
        return request<void>(`/api/mcp/tokens/${tokenId}`, { method: "DELETE" });
      },

      /**
       * Browser approval: the CLI never sees a token the user has to copy.
       * These act on a code the client generated, not on a project.
       */
      describeDeviceRequest(userCode: string) {
        return request<DeviceAuthRequest>(`/api/mcp/device/${userCode}`);
      },
      approveDeviceRequest(userCode: string) {
        return request<{ approved: true }>(
          `/api/mcp/device/${userCode}/approve`,
          { method: "POST" },
        );
      },
      denyDeviceRequest(userCode: string) {
        return request<{ denied: true }>(`/api/mcp/device/${userCode}/deny`, {
          method: "POST",
        });
      },

      getWorkspaceLinks(projectId: string) {
        return request<WorkspaceLink[]>(
          `/api/projects/${projectId}/workspace-links`,
        );
      },
      removeWorkspaceLink(projectId: string, linkId: string) {
        return request<void>(
          `/api/projects/${projectId}/workspace-links/${linkId}`,
          { method: "DELETE" },
        );
      },
    },

    members: {
      list(projectId: string) {
        return request<ProjectMember[]>(`/api/projects/${projectId}/members`);
      },
      updateRole(projectId: string, userId: string, role: ProjectMemberRole) {
        return request<ProjectMember>(
          `/api/projects/${projectId}/members/${userId}`,
          { method: "PATCH", body: JSON.stringify({ role }) },
        );
      },
      remove(projectId: string, userId: string) {
        return request<void>(`/api/projects/${projectId}/members/${userId}`, {
          method: "DELETE",
        });
      },
    },

    invites: {
      list(projectId: string) {
        return request<ProjectInvite[]>(`/api/projects/${projectId}/invites`);
      },
      create(projectId: string, data: CreateInviteInput = {}) {
        return request<ProjectInvite>(`/api/projects/${projectId}/invites`, {
          method: "POST",
          body: JSON.stringify(data),
        });
      },
      revoke(projectId: string, inviteId: string) {
        return request<void>(
          `/api/projects/${projectId}/invites/${inviteId}`,
          { method: "DELETE" },
        );
      },
    },

    // Documents
    listDocuments(projectId: string) {
      return request<Document[]>(`/api/projects/${projectId}/documents`);
    },

    createDocument(
      projectId: string,
      data: {
        title: string;
        content?: string;
        contentJson?: unknown[];
        folderId?: string | null;
      },
    ) {
      return request<Document>(`/api/projects/${projectId}/documents`, {
        method: "POST",
        body: JSON.stringify(data),
      });
    },

    getDocument(projectId: string, documentId: string) {
      return request<DocumentDetail>(
        `/api/projects/${projectId}/documents/${documentId}`,
      );
    },

    updateDocument(
      projectId: string,
      documentId: string,
      data: {
        title?: string;
        content?: string;
        contentJson?: unknown[];
        /** Null moves the document back to the root. */
        folderId?: string | null;
      },
    ) {
      return request<Document>(
        `/api/projects/${projectId}/documents/${documentId}`,
        { method: "PATCH", body: JSON.stringify(data) },
      );
    },

    /**
     * Saves only the blocks that changed. A 409 means one of them was changed
     * by someone else since it was loaded; nothing in the save was applied.
     */
    saveDocumentBlocks(
      projectId: string,
      documentId: string,
      ops: DocumentBlockOp[],
    ) {
      return request<SaveDocumentBlocksResult>(
        `/api/projects/${projectId}/documents/${documentId}/blocks`,
        { method: "PATCH", body: JSON.stringify({ ops }) },
      );
    },

    listDocumentVersions(projectId: string, documentId: string) {
      return request<DocumentVersionSummary[]>(
        `/api/projects/${projectId}/documents/${documentId}/versions`,
      );
    },

    getDocumentVersion(projectId: string, documentId: string, version: number) {
      return request<DocumentVersion>(
        `/api/projects/${projectId}/documents/${documentId}/versions/${version}`,
      );
    },

    /** `from` omitted diffs against the version just before this one. */
    getDocumentVersionDiff(
      projectId: string,
      documentId: string,
      version: number,
      from?: number,
    ) {
      const query = from === undefined ? "" : `?from=${from}`;
      return request<DocumentVersionDiff>(
        `/api/projects/${projectId}/documents/${documentId}/versions/${version}/diff${query}`,
      );
    },

    /**
     * Restoring writes the old body as a new version; history is kept. Can
     * fail with a 409 like a block save.
     */
    restoreDocumentVersion(
      projectId: string,
      documentId: string,
      version: number,
    ) {
      return request<DocumentDetail>(
        `/api/projects/${projectId}/documents/${documentId}/versions/${version}/restore`,
        { method: "POST" },
      );
    },

    removeDocument(projectId: string, documentId: string) {
      return request<void>(
        `/api/projects/${projectId}/documents/${documentId}`,
        { method: "DELETE" },
      );
    },

    listDocumentShares(projectId: string, documentId: string) {
      return request<DocumentShare[]>(
        `/api/projects/${projectId}/documents/${documentId}/shares`,
      );
    },

    createDocumentShare(
      projectId: string,
      documentId: string,
      data: { userId: string; role: ShareRole },
    ) {
      return request<DocumentShare>(
        `/api/projects/${projectId}/documents/${documentId}/shares`,
        { method: "POST", body: JSON.stringify(data) },
      );
    },

    removeDocumentShare(
      projectId: string,
      documentId: string,
      userId: string,
    ) {
      return request<void>(
        `/api/projects/${projectId}/documents/${documentId}/shares/${userId}`,
        { method: "DELETE" },
      );
    },

    listFolders(projectId: string) {
      return request<DocumentFolder[]>(
        `/api/projects/${projectId}/documents/folders`,
      );
    },

    createFolder(projectId: string, data: { name: string }) {
      return request<DocumentFolder>(
        `/api/projects/${projectId}/documents/folders`,
        { method: "POST", body: JSON.stringify(data) },
      );
    },

    updateFolder(
      projectId: string,
      folderId: string,
      data: { name: string },
    ) {
      return request<DocumentFolder>(
        `/api/projects/${projectId}/documents/folders/${folderId}`,
        { method: "PATCH", body: JSON.stringify(data) },
      );
    },

    removeFolder(projectId: string, folderId: string) {
      return request<void>(
        `/api/projects/${projectId}/documents/folders/${folderId}`,
        { method: "DELETE" },
      );
    },

    listFolderShares(projectId: string, folderId: string) {
      return request<DocumentShare[]>(
        `/api/projects/${projectId}/documents/folders/${folderId}/shares`,
      );
    },

    createFolderShare(
      projectId: string,
      folderId: string,
      data: { userId: string; role: ShareRole },
    ) {
      return request<DocumentShare>(
        `/api/projects/${projectId}/documents/folders/${folderId}/shares`,
        { method: "POST", body: JSON.stringify(data) },
      );
    },

    removeFolderShare(
      projectId: string,
      folderId: string,
      userId: string,
    ) {
      return request<void>(
        `/api/projects/${projectId}/documents/folders/${folderId}/shares/${userId}`,
        { method: "DELETE" },
      );
    },
  },

  invites: {
    get(token: string) {
      return request<PublicInvite>(`/api/invites/${token}`);
    },
    accept(
      token: string,
      data: {
        firstName: string;
        lastName: string;
        email: string;
        password: string;
      },
    ) {
      return request<AcceptInviteResponse>(`/api/invites/${token}/accept`, {
        method: "POST",
        body: JSON.stringify(data),
      });
    },
    join(token: string) {
      return request<{ projectId: string; alreadyMember: boolean }>(
        `/api/invites/${token}/join`,
        { method: "POST" },
      );
    },
  },

  slack: {
    getWorkspaces(projectId: string) {
      return request<SlackWorkspace[]>(`/api/projects/${projectId}/slack/workspaces`);
    },
    getAuthUrl(projectId: string) {
      const token = getToken();
      return `${API_BASE}/api/projects/${projectId}/slack/oauth?token=${encodeURIComponent(token ?? "")}`;
    },
    disconnect(projectId: string, workspaceId: string) {
      return request<void>(`/api/projects/${projectId}/slack/workspaces/${workspaceId}`, {
        method: "DELETE",
      });
    },
    getNotificationStatus(projectId: string) {
      return request<SlackNotificationStatus>(
        `/api/projects/${projectId}/slack/notifications`,
      );
    },
    setNotificationPreference(projectId: string, dmEnabled: boolean) {
      return request<SlackNotificationStatus>(
        `/api/projects/${projectId}/slack/notifications`,
        { method: "PATCH", body: JSON.stringify({ dmEnabled }) },
      );
    },
    /** Looks the email up in Slack and DMs a code to that account. */
    sendSlackVerificationCode(projectId: string, email: string) {
      return request<{ slackUserName: string; teamName: string }>(
        `/api/projects/${projectId}/slack/notifications/verify`,
        { method: "POST", body: JSON.stringify({ email }) },
      );
    },
    confirmSlackVerificationCode(projectId: string, code: string) {
      return request<SlackNotificationStatus>(
        `/api/projects/${projectId}/slack/notifications/confirm`,
        { method: "POST", body: JSON.stringify({ code }) },
      );
    },
    unlinkSlackAccount(projectId: string) {
      return request<SlackNotificationStatus>(
        `/api/projects/${projectId}/slack/notifications/link`,
        { method: "DELETE" },
      );
    },
  },

  /**
   * The sidebar inbox. Account-wide rather than per-project: the bell is on
   * screen whether or not a project is open.
   */
  notifications: {
    list() {
      return request<AppNotification[]>("/api/notifications");
    },
    unreadCount() {
      return request<{ count: number }>("/api/notifications/unread-count");
    },
    markRead(id: string) {
      return request<AppNotification>(`/api/notifications/${id}/read`, {
        method: "POST",
      });
    },
    markAllRead() {
      return request<void>("/api/notifications/read-all", { method: "POST" });
    },
  },

  /** Super Admin only — the server rejects everyone else with a 403. */
  errorLogs: {
    list(params: {
      limit?: number;
      offset?: number;
      status?: number;
      search?: string;
    } = {}) {
      const query = new URLSearchParams();
      if (params.limit !== undefined) query.set("limit", String(params.limit));
      if (params.offset) query.set("offset", String(params.offset));
      if (params.status) query.set("status", String(params.status));
      if (params.search?.trim()) query.set("search", params.search.trim());
      const suffix = query.toString() ? `?${query}` : "";
      return request<{ rows: ErrorLogEntry[]; total: number }>(
        `/api/admin/error-logs${suffix}`,
      );
    },
    /** The full row, stack included. */
    get(id: string) {
      return request<ErrorLogEntry>(`/api/admin/error-logs/${id}`);
    },
    clear() {
      return request<void>("/api/admin/error-logs", { method: "DELETE" });
    },
  },
};
