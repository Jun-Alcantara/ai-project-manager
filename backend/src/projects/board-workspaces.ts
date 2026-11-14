/**
 * The slice of `BoardCloneService` that ProjectsService, KanbanService and
 * AiService call. A dependency-free injection token (bound with
 * `useExisting` in ProjectsModule) so importing those services does not drag
 * in GitService and, through it, the ESM-only `octokit` that the jest setup
 * cannot load.
 */
export abstract class BoardWorkspaces {
  /** Starts a fresh clone of the board's repositories; 400 when it has none. */
  abstract startClone(projectId: string, boardId: string): Promise<unknown>;
  /** Cancels any clone and deletes the board's folder. Never throws. */
  abstract removeBoardWorkspace(boardId: string): Promise<void>;
  /** `removeBoardWorkspace` for each board. Never throws. */
  abstract removeBoardWorkspaces(boardIds: string[]): Promise<void>;
  abstract boardIdsForProject(projectId: string): Promise<string[]>;
  /**
   * Calls `listener` whenever a board's folder changes under it: a clone
   * starting (the folder is wiped), a clone finishing, or the folder being
   * deleted (board deleted, last repository unlinked). Returns an unsubscribe.
   */
  abstract onWorkspaceChange(listener: (boardId: string) => void): () => void;
}
