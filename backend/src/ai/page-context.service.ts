import { Injectable, Logger } from '@nestjs/common';
import { KanbanService } from '../kanban/kanban.service';
import { DocumentsService } from '../documents/documents.service';

/**
 * Turns "which page is the user looking at" into a block appended to the
 * agent's system prompt for one request.
 *
 * The frontend sends only the pathname it is already on; every name is resolved
 * here, from the database. That keeps the URL the single source of truth — no
 * component has to publish its state to a store for the chat to see it — and it
 * means the client cannot invent a board name it does not have access to.
 *
 * Deliberately a pointer, not a payload: the identity and title of what is
 * open, plus a nudge that `kanban_manage` can fetch the rest. Inlining task
 * bodies would spend tokens on every message, including the ones that have
 * nothing to do with what happens to be open.
 */
@Injectable()
export class PageContextService {
  private readonly logger = new Logger(PageContextService.name);

  constructor(
    private readonly kanbanService: KanbanService,
    private readonly documentsService: DocumentsService,
  ) {}

  /**
   * @param pathname e.g. "/projects/:id/kanban/:boardId"
   * @param taskId   the ?taskId= param, when a card is open
   * @returns a system-prompt block, or null when there is nothing worth saying
   */
  async build(
    projectId: string,
    userId: string,
    pathname: string | undefined,
    taskId?: string,
  ): Promise<string | null> {
    if (!pathname) return null;

    try {
      const lines = await this.describe(projectId, userId, pathname, taskId);
      if (lines.length === 0) return null;

      return [
        '## Current page',
        '',
        'The user is looking at this right now. When they say "this task",',
        '"this board", "this document" or "here", they mean what is below.',
        '',
        ...lines,
      ].join('\n');
    } catch (err) {
      // Page context is a convenience. A deleted board or a revoked share must
      // never take the whole conversation down with it.
      this.logger.warn(
        `Could not resolve page context for ${pathname}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  private async describe(
    projectId: string,
    userId: string,
    pathname: string,
    taskId?: string,
  ): Promise<string[]> {
    const board = pathname.match(/^\/projects\/[^/]+\/kanban\/([^/?#]+)/)?.[1];
    if (board) return this.describeBoard(projectId, userId, board, taskId);

    if (/^\/projects\/[^/]+\/kanban\/?$/.test(pathname)) {
      return ['Page: the list of kanban boards for this project.'];
    }

    const documentId = pathname.match(
      /^\/projects\/[^/]+\/documents\/([^/?#]+)/,
    )?.[1];
    // "folder" is a route segment, not a document id.
    if (documentId && documentId !== 'folder') {
      return this.describeDocument(projectId, userId, documentId);
    }

    if (
      /^\/projects\/[^/]+\/documents(\/folder\/[^/?#]+)?\/?$/.test(pathname)
    ) {
      return ['Page: the document library for this project.'];
    }

    return [];
  }

  private async describeBoard(
    projectId: string,
    userId: string,
    boardId: string,
    taskId?: string,
  ): Promise<string[]> {
    // Access-checked, and the gate for the task below: a task is only described
    // once its board has been confirmed readable by this user.
    const board = await this.kanbanService.getBoardSummary(
      projectId,
      boardId,
      userId,
    );
    const lines = [`Board: ${board.name} (id ${board.id})`];

    if (taskId) {
      const task = await this.kanbanService.getTaskPreview(taskId);
      const label = task.reference
        ? `${task.reference} — ${task.title}`
        : task.title;
      lines.push(
        `Open task: ${label} (id ${taskId})`,
        '',
        'Use kanban_manage with action "get_task" for its full body, comments',
        'and subtasks. Do not ask the user to paste details you can fetch.',
      );
    } else {
      lines.push(
        '',
        'No card is open. Use kanban_manage with action "get_board" to see its',
        'columns and tasks.',
      );
    }

    return lines;
  }

  private async describeDocument(
    projectId: string,
    userId: string,
    documentId: string,
  ): Promise<string[]> {
    const doc = await this.documentsService.getDocument(
      projectId,
      documentId,
      userId,
    );
    return [
      `Open document: ${doc.title} (id ${documentId})`,
      '',
      'You have no tool that reads document bodies, so ask the user to paste',
      'any part you need rather than guessing at its contents.',
    ];
  }
}
