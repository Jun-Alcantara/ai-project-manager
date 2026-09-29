import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { Document } from '../entities/document.entity';
import { DocumentBlock } from '../entities/document-block.entity';
import { DocumentShare } from '../entities/document-share.entity';
import { User } from '../entities/user.entity';
import { ProjectsService } from '../projects/projects.service';
import { FoldersService } from './folders.service';
import { DocumentBlockRevision } from '../entities/document-block-revision.entity';
import { BlockNoteMarkdownService } from './blocknote-markdown.service';
import { InlineImagesService } from './inline-images.service';
import {
  applyBlockOps,
  buildTree,
  opsForTree,
  type ApplyConflict,
  type ApplyResult,
  type BlockNode,
  type BlockOp,
  type BlockRow,
} from './block-tree';
import { planMarkdownEdits, type MarkdownEdit } from './markdown-edits';
import {
  diffStates,
  planRevisions,
  stateFromRevisions,
  type VersionDiff,
} from './block-history';
import {
  CreateDocumentDto,
  SaveBlocksDto,
  ShareDocumentDto,
  UpdateDocumentDto,
} from './dto/documents.dto';
import {
  type DocumentAccessLevel,
  type FolderAccessLevel,
  type OwnerView,
  type ShareView,
} from './views';
import type { ShareRole } from '../entities/document-share.entity';

export interface DocumentView {
  id: string;
  projectId: string;
  folderId: string | null;
  ownerUserId: string;
  title: string;
  owner: OwnerView | null;
  accessLevel: DocumentAccessLevel;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentDetailView extends DocumentView {
  /** Lossy markdown — what the AI and MCP tools read. */
  content: string | null;
  /** The BlockNote block tree, rebuilt from the block rows. */
  contentJson: BlockNode[];
  /** The body's version; bumped by one on every body write. */
  version: number;
  /**
   * Each block's version, by block id — what a partial save sends back as
   * `expectedVersion` for the blocks it touches.
   */
  blockVersions: Record<string, number>;
}

/** What a partial save hands back. */
export interface SaveBlocksResult {
  version: number;
  /** New versions of the blocks this save wrote, by block id. */
  blockVersions: Record<string, number>;
  /** Ids this save deleted, nested blocks included. */
  deleted: string[];
  /**
   * New full props of blocks whose props the server changed — a pasted
   * base64 image moved into file storage — so the editor can match them.
   */
  rewritten: Record<string, Record<string, unknown>>;
  updatedAt: Date;
}

/** An edit as an MCP caller sends it: markdown, not yet parsed. */
export type MarkdownEditInput =
  | { op: 'replace'; id: string; expectedVersion: number; markdown: string }
  | {
      op: 'insert';
      markdown: string;
      afterId?: string;
      position?: 'start' | 'end';
    }
  | { op: 'delete'; id: string; expectedVersion: number };

/** One entry of a document's history list. */
export interface DocumentVersionSummary {
  version: number;
  savedAt: Date;
  user: OwnerView | null;
  /** Blocks created, edited, only moved, and deleted in this version. */
  added: number;
  edited: number;
  moved: number;
  deleted: number;
}

/** A past version of the whole body. */
export interface DocumentVersionView {
  version: number;
  contentJson: BlockNode[];
  content: string;
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/**
 * Documents are private by default — only the owner can see one until it is
 * shared. Effective access is the strongest of:
 *
 *  1. document owner          -> 'owner'  (edit, delete, manage shares)
 *  2. a direct document share -> 'view' | 'edit'
 *  3. a share on the folder the document sits in -> 'view' | 'edit'
 *  4. the folder's owner      -> 'edit'   (implicit — never delete)
 *
 * A document the caller has no access to reads as a 404, never a 403, so a
 * random uuid does not reveal that a document exists.
 */
@Injectable()
export class DocumentsService {
  constructor(
    @InjectRepository(Document)
    private readonly docRepo: Repository<Document>,
    @InjectRepository(DocumentBlock)
    private readonly blockRepo: Repository<DocumentBlock>,
    @InjectRepository(DocumentBlockRevision)
    private readonly revisionRepo: Repository<DocumentBlockRevision>,
    @InjectRepository(DocumentShare)
    private readonly shareRepo: Repository<DocumentShare>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly projectsService: ProjectsService,
    private readonly folders: FoldersService,
    private readonly markdown: BlockNoteMarkdownService,
    private readonly inlineImages: InlineImagesService,
    private readonly dataSource: DataSource,
  ) {}

  // ------------------------------------------------------------- access

  /** Resolves a single document's effective access, or null when none. */
  private async resolveDocumentAccess(
    doc: Document,
    userId: string,
  ): Promise<DocumentAccessLevel | null> {
    if (doc.ownerUserId === userId) return 'owner';
    const direct = await this.shareRepo.findOne({
      where: { documentId: doc.id, userId },
    });
    if (direct) return direct.role;
    if (doc.folderId) {
      const folderLevel = await this.folders.resolveFolderAccess(
        doc.folderId,
        userId,
      );
      if (folderLevel) {
        return folderLevel === 'owner' ? 'edit' : folderLevel;
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- CRUD

  /** Every document the user can see, each tagged with its effective level. */
  async listDocuments(
    projectId: string,
    userId: string,
  ): Promise<DocumentView[]> {
    await this.projectsService.findOne(projectId, userId);
    const docs = await this.docRepo.find({
      where: { projectId },
      order: { createdAt: 'ASC' },
    });
    if (docs.length === 0) return [];

    const [owners, directs, folderLevels] = await Promise.all([
      this.loadOwners(docs),
      this.loadDirectShares(docs, userId),
      this.folders.loadFolderLevelsForProject(projectId, userId),
    ]);

    return docs
      .map((doc) => {
        const level = this.resolveListLevel(doc, userId, directs, folderLevels);
        if (!level) return null;
        return this.toView(doc, owners.get(doc.ownerUserId) ?? null, level);
      })
      .filter((v): v is DocumentView => v !== null);
  }

  async getDocument(
    projectId: string,
    documentId: string,
    userId: string,
  ): Promise<DocumentDetailView> {
    await this.projectsService.findOne(projectId, userId);
    const doc = await this.loadDocument(projectId, documentId);
    const level = await this.resolveDocumentAccess(doc, userId);
    if (!level) throw new NotFoundException('Document not found');
    // Only a document that still needs splitting pays for the locked path.
    const { doc: current, rows } =
      doc.version === 0
        ? await this.dataSource.transaction((manager) =>
            this.loadBody(manager, doc.id),
          )
        : {
            doc,
            rows: (
              await this.blockRepo.find({ where: { documentId: doc.id } })
            ).map((row) => this.toRow(row)),
          };
    return this.toDetailView(
      current,
      await this.loadOwner(doc.ownerUserId),
      level,
      rows,
    );
  }

  /** Any project member can create; the creator owns the document. */
  async createDocument(
    projectId: string,
    dto: CreateDocumentDto,
    userId: string,
  ): Promise<DocumentView> {
    await this.projectsService.findOne(projectId, userId);
    if (dto.folderId) {
      await this.folders.assertCanCreateInFolder(
        projectId,
        dto.folderId,
        userId,
      );
    }
    const tree = await this.treeFromInput(dto.contentJson, dto.content);
    const ops = opsForTree(tree, []);
    await this.moveInlineImages(ops);
    const doc = await this.dataSource.transaction(async (manager) => {
      const created = await manager.save(
        manager.create(Document, {
          projectId,
          folderId: dto.folderId ?? null,
          ownerUserId: userId,
          title: dto.title,
          content: null,
          contentJson: null,
        }),
      );
      // Commits as version 1. An empty body commits nothing and stays at 0,
      // which the first open treats as an (empty) split — same end state.
      await this.commitOps(manager, created, [], ops, userId);
      return created;
    });
    return this.toView(doc, await this.loadOwner(userId), 'owner');
  }

  async updateDocument(
    projectId: string,
    documentId: string,
    dto: UpdateDocumentDto,
    userId: string,
  ): Promise<DocumentView> {
    await this.projectsService.findOne(projectId, userId);
    const doc = await this.loadDocument(projectId, documentId);
    const level = await this.resolveDocumentAccess(doc, userId);
    if (!level) throw new NotFoundException('Document not found');
    if (level === 'view') {
      throw new ForbiddenException('You can only view this document');
    }

    // Moving a document (folderId, null meaning "back to root") is owner-only:
    // a shared editor gets the words, not the placement.
    if (dto.folderId !== undefined) {
      if (level !== 'owner') {
        throw new ForbiddenException(
          'Only the document owner can move it between folders',
        );
      }
      if (dto.folderId !== null) {
        await this.folders.assertFolderAccessible(
          projectId,
          dto.folderId,
          userId,
        );
      }
      doc.folderId = dto.folderId;
    }

    // ValidationPipe hands back a DTO instance carrying every declared field as
    // an own key, so a PATCH of one field would otherwise assign `undefined`
    // over the rest and blank them out in the response.
    const patch = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    );
    if (patch.title !== undefined) doc.title = patch.title;

    // A whole-body write — the editor now saves through saveBlocks, so this is
    // for callers that only have markdown or a full tree. Either replaces
    // every block; the tree wins when both are sent.
    const replacesBody =
      patch.content !== undefined || patch.contentJson !== undefined;
    const tree = replacesBody
      ? await this.treeFromInput(dto.contentJson, dto.content)
      : null;

    const saved = await this.dataSource.transaction(async (manager) => {
      if (!tree) {
        const locked = await this.lockDocument(manager, doc.id);
        locked.title = doc.title;
        locked.folderId = doc.folderId;
        return manager.save(locked);
      }
      const { doc: locked, rows } = await this.loadBody(manager, doc.id);
      locked.title = doc.title;
      locked.folderId = doc.folderId;
      const ops = opsForTree(tree, rows);
      await this.moveInlineImages(ops);
      const result = await this.commitOps(manager, locked, rows, ops, userId, {
        merge: false,
      });
      if ('conflicts' in result) {
        // The tree was built from this very row set under the lock; a
        // conflict here would be a bug, not a race.
        throw new ConflictException({ conflicts: result.conflicts });
      }
      return manager.save(locked);
    });
    return this.toView(saved, await this.loadOwner(doc.ownerUserId), level);
  }

  /**
   * A partial body save: only the blocks that changed, each carrying the
   * version its writer last saw. Lands whole or not at all — one stale block
   * and the save is refused with a 409 naming it, so nobody's edit to that
   * block is silently overwritten.
   */
  async saveBlocks(
    projectId: string,
    documentId: string,
    dto: SaveBlocksDto,
    userId: string,
  ): Promise<SaveBlocksResult> {
    await this.projectsService.findOne(projectId, userId);
    const doc = await this.loadDocument(projectId, documentId);
    const level = await this.resolveDocumentAccess(doc, userId);
    if (!level) throw new NotFoundException('Document not found');
    if (level === 'view') {
      throw new ForbiddenException('You can only view this document');
    }

    const ops = dto.ops.map((op): BlockOp => {
      if (op.op === 'delete') {
        if (op.expectedVersion === null) {
          throw new BadRequestException(
            `Deleting block ${op.id} needs its expectedVersion`,
          );
        }
        return { op: 'delete', id: op.id, expectedVersion: op.expectedVersion };
      }
      return {
        op: 'upsert',
        id: op.id,
        parentId: op.parentId ?? null,
        afterId: op.afterId ?? null,
        type: op.type!,
        props: op.props,
        content: op.content,
        expectedVersion: op.expectedVersion,
      };
    });

    // Uploads happen before the lock is taken: they can be slow, and nothing
    // about them depends on the document's current state.
    const rewritten = await this.moveInlineImages(ops);

    return this.dataSource.transaction(async (manager) => {
      const { doc: locked, rows } = await this.loadBody(manager, doc.id);
      const result = await this.commitOps(manager, locked, rows, ops, userId);
      if ('conflicts' in result) {
        throw new ConflictException({
          message: 'Some blocks were changed by someone else',
          conflicts: result.conflicts,
          version: locked.version,
        });
      }
      return {
        version: locked.version,
        blockVersions: Object.fromEntries(
          result.upserts.map((row) => [row.id, row.version]),
        ),
        deleted: result.deletes,
        rewritten,
        updatedAt: locked.updatedAt,
      };
    });
  }

  // ------------------------------------------------------------ AI edits

  /**
   * Block edits written in markdown — the MCP tools' way in. Goes through the
   * same version check as the editor, so an agent working from a stale read
   * is refused rather than overwriting the user.
   *
   * Never merged into an editing session: an agent acts as the user it runs
   * for, so a merge would fold its change into that person's own recent
   * edit, and History would no longer show what the agent did on its own.
   */
  async editBlocksWithMarkdown(
    projectId: string,
    documentId: string,
    edits: MarkdownEditInput[],
    userId: string,
  ): Promise<{
    version: number;
    changed: { id: string; version: number; markdown: string }[];
    deleted: string[];
  }> {
    await this.projectsService.findOne(projectId, userId);
    const doc = await this.loadDocument(projectId, documentId);
    const level = await this.resolveDocumentAccess(doc, userId);
    if (!level) throw new NotFoundException('Document not found');
    if (level === 'view') {
      throw new ForbiddenException('You can only view this document');
    }

    // Parsed before the lock: conversion is the slow part and needs no state.
    const parsed: MarkdownEdit[] = await Promise.all(
      edits.map(async (edit): Promise<MarkdownEdit> => {
        if (edit.op === 'delete') return edit;
        const blocks = await this.markdown.fromMarkdown(edit.markdown);
        return edit.op === 'replace'
          ? { ...edit, blocks }
          : {
              op: 'insert',
              blocks,
              afterId: edit.afterId,
              position: edit.position,
            };
      }),
    );

    return this.dataSource.transaction(async (manager) => {
      const { doc: locked, rows } = await this.loadBody(manager, doc.id);
      const plan = planMarkdownEdits(rows, parsed);
      if ('error' in plan) throw new BadRequestException(plan.error);
      await this.moveInlineImages(plan.ops);
      const result = await this.commitOps(
        manager,
        locked,
        rows,
        plan.ops,
        userId,
        { merge: false },
      );
      if ('conflicts' in result) {
        throw new ConflictException({
          message:
            'Some blocks were changed since you read them — re-read them and apply your edit to the current content',
          conflicts: result.conflicts,
          version: locked.version,
        });
      }
      const changed = await Promise.all(
        result.upserts.map(async (row) => ({
          id: row.id,
          version: row.version,
          markdown: await this.blockMarkdown(row),
        })),
      );
      return { version: locked.version, changed, deleted: result.deletes };
    });
  }

  /** One block's own markdown, its nested blocks left out. */
  async blockMarkdown(block: {
    id: string;
    type: string;
    props?: Record<string, unknown>;
    content?: unknown;
  }): Promise<string> {
    const node: BlockNode = {
      id: block.id,
      type: block.type,
      props: block.props ?? {},
      children: [],
    };
    if (block.content !== null && block.content !== undefined) {
      node.content = block.content;
    }
    return this.markdown.toMarkdown([node]);
  }

  // ------------------------------------------------------------- history

  /** Every version still in history, newest first. */
  async listVersions(
    projectId: string,
    documentId: string,
    userId: string,
  ): Promise<DocumentVersionSummary[]> {
    await this.assertCanView(projectId, documentId, userId);
    const rows = await this.revisionRepo.query<
      {
        version: number;
        savedAt: Date;
        userId: string | null;
        added: number;
        edited: number;
        moved: number;
        deleted: number;
      }[]
    >(
      `SELECT "version",
              max("updatedAt") AS "savedAt",
              (array_agg("userId") FILTER (WHERE "userId" IS NOT NULL))[1] AS "userId",
              count(*) FILTER (WHERE "kind" = 'created')::int AS "added",
              count(*) FILTER (WHERE "kind" = 'edited')::int AS "edited",
              count(*) FILTER (WHERE "kind" = 'moved')::int AS "moved",
              count(*) FILTER (WHERE "kind" = 'deleted')::int AS "deleted"
         FROM "document_block_revisions"
        WHERE "documentId" = $1
        GROUP BY "version"
        ORDER BY "version" DESC`,
      [documentId],
    );

    const userIds = [
      ...new Set(rows.map((r) => r.userId).filter((id) => id !== null)),
    ];
    const users = userIds.length
      ? await this.userRepo.find({ where: { id: In(userIds) } })
      : [];
    const byId = new Map(users.map((u) => [u.id, this.toOwnerView(u)]));
    return rows.map((row) => ({
      version: row.version,
      savedAt: row.savedAt,
      user: row.userId ? (byId.get(row.userId) ?? null) : null,
      added: row.added,
      edited: row.edited,
      moved: row.moved,
      deleted: row.deleted,
    }));
  }

  /** The whole document as it was at one version. */
  async getVersion(
    projectId: string,
    documentId: string,
    version: number,
    userId: string,
  ): Promise<DocumentVersionView> {
    const doc = await this.assertCanView(projectId, documentId, userId);
    await this.assertVersionExists(doc, version);
    const tree = buildTree(
      await this.stateAt(this.dataSource.manager, doc.id, version),
    );
    return {
      version,
      contentJson: tree,
      content: await this.markdown.toMarkdown(tree),
    };
  }

  /**
   * What changed between two versions. `from` defaults to the version just
   * before `version` that is still in history — 0, the empty document, when
   * there is none.
   */
  async diffVersions(
    projectId: string,
    documentId: string,
    version: number,
    from: number | undefined,
    userId: string,
  ): Promise<VersionDiff & { from: number; to: number }> {
    const doc = await this.assertCanView(projectId, documentId, userId);
    await this.assertVersionExists(doc, version);
    let base = from;
    if (base === undefined) {
      const [row] = await this.revisionRepo.query<{ version: number | null }[]>(
        `SELECT max("version") AS "version" FROM "document_block_revisions"
          WHERE "documentId" = $1 AND "version" < $2`,
        [doc.id, version],
      );
      base = row?.version ?? 0;
    } else if (base !== 0) {
      await this.assertVersionExists(doc, base);
    }
    const manager = this.dataSource.manager;
    const [before, after] = await Promise.all([
      base === 0 ? Promise.resolve([]) : this.stateAt(manager, doc.id, base),
      this.stateAt(manager, doc.id, version),
    ]);
    return { from: base, to: version, ...diffStates(before, after) };
  }

  /**
   * Puts the body back the way it was at `version`, as a new version on top —
   * history is never rewritten, so a restore can itself be undone.
   */
  async restoreVersion(
    projectId: string,
    documentId: string,
    version: number,
    userId: string,
  ): Promise<DocumentDetailView> {
    await this.projectsService.findOne(projectId, userId);
    const doc = await this.loadDocument(projectId, documentId);
    const level = await this.resolveDocumentAccess(doc, userId);
    if (!level) throw new NotFoundException('Document not found');
    if (level === 'view') {
      throw new ForbiddenException('You can only view this document');
    }
    await this.assertVersionExists(doc, version);

    const { doc: saved, rows } = await this.dataSource.transaction(
      async (manager) => {
        const { doc: locked, rows: current } = await this.loadBody(
          manager,
          doc.id,
        );
        const target = buildTree(await this.stateAt(manager, doc.id, version));
        const ops = opsForTree(target, current);
        const result = await this.commitOps(
          manager,
          locked,
          current,
          ops,
          userId,
          { merge: false },
        );
        if ('conflicts' in result) {
          throw new ConflictException({ conflicts: result.conflicts });
        }
        return { doc: locked, rows: result.rows };
      },
    );
    return this.toDetailView(
      saved,
      await this.loadOwner(saved.ownerUserId),
      level,
      rows,
    );
  }

  /** Deletion is owner-only; everyone else reads a 404. */
  async removeDocument(
    projectId: string,
    documentId: string,
    userId: string,
  ): Promise<void> {
    await this.projectsService.findOne(projectId, userId);
    const doc = await this.loadDocument(projectId, documentId);
    const level = await this.resolveDocumentAccess(doc, userId);
    if (level !== 'owner') throw new NotFoundException('Document not found');
    await this.docRepo.remove(doc);
  }

  // -------------------------------------------------------------- shares

  async listDocumentShares(
    projectId: string,
    documentId: string,
    userId: string,
  ): Promise<ShareView[]> {
    await this.projectsService.findOne(projectId, userId);
    const doc = await this.loadDocument(projectId, documentId);
    if ((await this.resolveDocumentAccess(doc, userId)) !== 'owner') {
      throw new NotFoundException('Document not found');
    }
    const rows = await this.shareRepo.find({
      where: { documentId },
      relations: { user: true },
      order: { createdAt: 'ASC' },
    });
    return rows.map((row) => this.toShareView(row));
  }

  async createDocumentShare(
    projectId: string,
    documentId: string,
    dto: ShareDocumentDto,
    userId: string,
  ): Promise<ShareView> {
    await this.projectsService.findOne(projectId, userId);
    const doc = await this.loadDocument(projectId, documentId);
    if ((await this.resolveDocumentAccess(doc, userId)) !== 'owner') {
      throw new NotFoundException('Document not found');
    }
    await this.assertShareTarget(projectId, doc.ownerUserId, dto.userId);
    await this.upsertShare(documentId, dto.userId, dto.role);
    return this.loadShareView(documentId, dto.userId);
  }

  async removeDocumentShare(
    projectId: string,
    documentId: string,
    targetUserId: string,
    userId: string,
  ): Promise<void> {
    await this.projectsService.findOne(projectId, userId);
    const doc = await this.loadDocument(projectId, documentId);
    if ((await this.resolveDocumentAccess(doc, userId)) !== 'owner') {
      throw new NotFoundException('Document not found');
    }
    await this.shareRepo.delete({ documentId, userId: targetUserId });
  }

  // ---------------------------------------------------------------- body

  /** Re-reads the document row under `SELECT ... FOR UPDATE`. */
  private async lockDocument(
    manager: EntityManager,
    documentId: string,
  ): Promise<Document> {
    const doc = await manager.findOne(Document, {
      where: { id: documentId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!doc) throw new NotFoundException('Document not found');
    return doc;
  }

  /**
   * Locks the document and returns it with its block rows, splitting a legacy
   * body into rows first when the document is still at version 0.
   *
   * The lock is what makes the split safe to do lazily: two requests opening
   * the same old document queue on it, and the second finds version 1 and
   * just reads.
   */
  private async loadBody(
    manager: EntityManager,
    documentId: string,
  ): Promise<{ doc: Document; rows: BlockRow[] }> {
    const doc = await this.lockDocument(manager, documentId);
    if (doc.version === 0) {
      const tree = await this.treeFromInput(doc.contentJson, doc.content);
      const ops = opsForTree(tree, []);
      await this.moveInlineImages(ops);
      await manager.delete(DocumentBlock, { documentId });
      // Its baseline revisions belong to nobody (userId null): the split is
      // the system's doing, not an edit. `touch: false` so merely opening an
      // old document does not show it as just updated.
      const result = await this.commitOps(manager, doc, [], ops, null, {
        touch: false,
      });
      if ('conflicts' in result) {
        throw new ConflictException({ conflicts: result.conflicts });
      }
      if (result.rows.length === 0) {
        // Empty body: nothing was committed, so mark it split by hand.
        await manager.query(
          `UPDATE "documents" SET "version" = 1, "contentJson" = NULL WHERE "id" = $1`,
          [documentId],
        );
        doc.version = 1;
        doc.contentJson = null;
      }
      return { doc, rows: result.rows };
    }

    const rows = await manager.find(DocumentBlock, { where: { documentId } });
    return { doc, rows: rows.map((row) => this.toRow(row)) };
  }

  /**
   * The one way a body changes: applies ops to the rows, writes the changed
   * block rows, records their history, and rebuilds the markdown copy — all
   * inside the caller's transaction, which must hold the document's lock.
   *
   * A save that turns out to change nothing writes nothing and keeps the
   * version where it was.
   */
  private async commitOps(
    manager: EntityManager,
    doc: Document,
    rows: BlockRow[],
    ops: BlockOp[],
    userId: string | null,
    options: { touch?: boolean; merge?: boolean } = {},
  ): Promise<ApplyConflict | (ApplyResult & { rows: BlockRow[] })> {
    const version = doc.version + 1;
    const result = applyBlockOps(rows, ops, version);
    if ('conflicts' in result) return result;
    if (result.upserts.length === 0 && result.deletes.length === 0) {
      return { ...result, rows };
    }

    if (result.deletes.length > 0) {
      await manager.delete(DocumentBlock, {
        documentId: doc.id,
        id: In(result.deletes),
      });
    }
    if (result.upserts.length > 0) {
      await manager.upsert(
        DocumentBlock,
        this.toEntities(doc.id, result.upserts),
        ['documentId', 'id'],
      );
    }

    const deleted = new Set(result.deletes);
    const current = new Map(
      rows.filter((row) => !deleted.has(row.id)).map((row) => [row.id, row]),
    );
    for (const row of result.upserts) current.set(row.id, row);
    const finalRows = [...current.values()];

    await this.recordHistory(manager, doc.id, {
      kinds: result.kinds,
      deletes: result.deletes,
      current,
      version,
      userId,
      merge: options.merge,
    });

    doc.content = await this.markdown.toMarkdown(buildTree(finalRows));
    doc.contentJson = null;
    doc.version = version;
    if (options.touch === false) {
      await manager.query(
        `UPDATE "documents" SET "version" = $2, "content" = $3, "contentJson" = NULL
          WHERE "id" = $1`,
        [doc.id, version, doc.content],
      );
    } else {
      await manager.save(doc);
    }
    return { ...result, rows: finalRows };
  }

  /** Writes one save's revisions, merged into open editing sessions. */
  private async recordHistory(
    manager: EntityManager,
    documentId: string,
    change: {
      kinds: ApplyResult['kinds'];
      deletes: string[];
      current: Map<string, BlockRow>;
      version: number;
      userId: string | null;
      merge?: boolean;
    },
  ): Promise<void> {
    const ids = [...Object.keys(change.kinds), ...change.deletes];
    if (ids.length === 0) return;
    const latest = await manager
      .getRepository(DocumentBlockRevision)
      .createQueryBuilder('r')
      .distinctOn(['r.blockId'])
      .where('r.documentId = :documentId', { documentId })
      .andWhere('r.blockId IN (:...ids)', { ids })
      .orderBy('r.blockId')
      .addOrderBy('r.version', 'DESC')
      .getMany();

    const writes = planRevisions({
      ...change,
      latest: new Map(latest.map((r) => [r.blockId, r])),
      now: new Date(),
    });

    const inserts = writes.flatMap((w) =>
      w.action === 'insert' ? [{ ...w.revision, documentId }] : [],
    );
    const removes = writes.flatMap((w) =>
      w.action === 'remove' ? [w.id] : [],
    );
    for (const chunk of chunks(inserts, 500)) {
      await manager.insert(
        DocumentBlockRevision,
        chunk as QueryDeepPartialEntity<DocumentBlockRevision>[],
      );
    }
    for (const w of writes) {
      if (w.action !== 'update') continue;
      await manager.update(
        DocumentBlockRevision,
        { id: w.id },
        w.revision as QueryDeepPartialEntity<DocumentBlockRevision>,
      );
    }
    if (removes.length > 0) {
      await manager.delete(DocumentBlockRevision, { id: In(removes) });
    }
  }

  /**
   * The document's rows at `version`: per block, its latest revision up to
   * then says whether and where it exists, and its latest revision with
   * content says what it holds.
   */
  private async stateAt(
    manager: EntityManager,
    documentId: string,
    version: number,
  ): Promise<BlockRow[]> {
    const latestUpTo = (withContent: boolean) => {
      const qb = manager
        .getRepository(DocumentBlockRevision)
        .createQueryBuilder('r')
        .distinctOn(['r.blockId'])
        .where('r.documentId = :documentId', { documentId })
        .andWhere('r.version <= :version', { version });
      if (withContent) qb.andWhere('r.hasContent = true');
      return qb.orderBy('r.blockId').addOrderBy('r.version', 'DESC').getMany();
    };
    const [placements, contents] = await Promise.all([
      latestUpTo(false),
      latestUpTo(true),
    ]);
    return stateFromRevisions(placements, contents);
  }

  /**
   * Swaps base64 images inside upserts for uploaded files, in place, and
   * returns the new props of each block it changed so the writer's editor
   * can show the same url. Never fails a save: an image that cannot be
   * uploaded stays inline.
   */
  private async moveInlineImages(
    ops: BlockOp[],
  ): Promise<Record<string, Record<string, unknown>>> {
    const upserts = ops.filter((op) => op.op === 'upsert');
    const { rows, rewritten } = await this.inlineImages.extractFromRows(
      upserts.map((op) => ({ id: op.id, props: op.props ?? {} })),
    );
    upserts.forEach((op, i) => {
      if (rewritten[op.id]) op.props = rows[i].props;
    });
    return rewritten;
  }

  /** Access check for the read-only history endpoints; returns the doc. */
  private async assertCanView(
    projectId: string,
    documentId: string,
    userId: string,
  ): Promise<Document> {
    await this.projectsService.findOne(projectId, userId);
    const doc = await this.loadDocument(projectId, documentId);
    if (!(await this.resolveDocumentAccess(doc, userId))) {
      throw new NotFoundException('Document not found');
    }
    return doc;
  }

  /**
   * Only versions still in history can be opened. Merging a session moves
   * its revision up to the session's last version, and pruning thins old
   * ones, so a number below the current version may simply not exist any
   * more — opening it would show a misleading in-between state.
   */
  private async assertVersionExists(
    doc: Document,
    version: number,
  ): Promise<void> {
    const found =
      Number.isInteger(version) &&
      version >= 1 &&
      version <= doc.version &&
      (
        await this.revisionRepo.query<unknown[]>(
          `SELECT 1 FROM "document_block_revisions"
            WHERE "documentId" = $1 AND "version" = $2 LIMIT 1`,
          [doc.id, version],
        )
      ).length > 0;
    if (!found) throw new NotFoundException('Version not found');
  }

  /** A block tree from whichever form a caller has; the tree wins. */
  private async treeFromInput(
    json: unknown[] | null | undefined,
    markdown: string | null | undefined,
  ): Promise<BlockNode[]> {
    if (json?.length) return json as BlockNode[];
    if (markdown) return this.markdown.fromMarkdown(markdown);
    return [];
  }

  /**
   * Rows as insertable entities. The cast is for `props`: TypeORM's deep
   * partial type cannot see that a jsonb Record is stored whole.
   */
  private toEntities(
    documentId: string,
    rows: BlockRow[],
  ): QueryDeepPartialEntity<DocumentBlock>[] {
    return rows.map(
      (row) =>
        ({ ...row, documentId }) as QueryDeepPartialEntity<DocumentBlock>,
    );
  }

  private toRow(block: DocumentBlock): BlockRow {
    return {
      id: block.id,
      parentId: block.parentId,
      position: block.position,
      type: block.type,
      props: block.props,
      content: block.content,
      version: block.version,
    };
  }

  // ------------------------------------------------------------- helpers

  private async loadDocument(
    projectId: string,
    documentId: string,
  ): Promise<Document> {
    const doc = await this.docRepo.findOne({
      where: { id: documentId, projectId },
    });
    if (!doc) throw new NotFoundException('Document not found');
    return doc;
  }

  private resolveListLevel(
    doc: Document,
    userId: string,
    directs: Map<string, ShareRole>,
    folderLevels: Map<string, FolderAccessLevel>,
  ): DocumentAccessLevel | null {
    if (doc.ownerUserId === userId) return 'owner';
    const direct = directs.get(doc.id);
    if (direct) return direct;
    if (doc.folderId) {
      const folderLevel = folderLevels.get(doc.folderId);
      if (folderLevel) {
        return folderLevel === 'owner' ? 'edit' : folderLevel;
      }
    }
    return null;
  }

  private async loadOwners(docs: Document[]): Promise<Map<string, OwnerView>> {
    const ids = [...new Set(docs.map((d) => d.ownerUserId))];
    if (ids.length === 0) return new Map();
    const users = await this.userRepo.find({ where: { id: In(ids) } });
    return new Map(users.map((u) => [u.id, this.toOwnerView(u)]));
  }

  private async loadDirectShares(
    docs: Document[],
    userId: string,
  ): Promise<Map<string, ShareRole>> {
    const ids = docs.map((d) => d.id);
    if (ids.length === 0) return new Map();
    const shares = await this.shareRepo.find({
      where: { documentId: In(ids), userId },
    });
    return new Map(shares.map((s) => [s.documentId, s.role]));
  }

  private toView(
    doc: Document,
    owner: OwnerView | null,
    level: DocumentAccessLevel,
  ): DocumentView {
    return {
      id: doc.id,
      projectId: doc.projectId,
      folderId: doc.folderId,
      ownerUserId: doc.ownerUserId,
      title: doc.title,
      owner,
      accessLevel: level,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private toDetailView(
    doc: Document,
    owner: OwnerView | null,
    level: DocumentAccessLevel,
    rows: BlockRow[],
  ): DocumentDetailView {
    return {
      ...this.toView(doc, owner, level),
      content: doc.content,
      contentJson: buildTree(rows),
      version: doc.version,
      blockVersions: Object.fromEntries(rows.map((r) => [r.id, r.version])),
    };
  }

  /** The person being shared in must be a member, and never the owner. */
  private async assertShareTarget(
    projectId: string,
    ownerUserId: string,
    targetUserId: string,
  ): Promise<void> {
    if (targetUserId === ownerUserId) {
      throw new BadRequestException(
        'The owner already has full access to their content',
      );
    }
    const role = await this.projectsService.getRole(projectId, targetUserId);
    if (!role) {
      throw new BadRequestException(
        'Only members of this project can be given access',
      );
    }
  }

  /** POST doubles as set-role: re-sharing with another role just updates it. */
  private async upsertShare(
    documentId: string,
    userId: string,
    role: ShareRole,
  ): Promise<void> {
    // Wrapped in a CTE so the statement TypeORM sees is a SELECT — a bare
    // `INSERT ... RETURNING` comes back as [rows, count] rather than rows.
    await this.shareRepo.query(
      `WITH upserted AS (
         INSERT INTO document_shares ("documentId", "userId", "role")
         VALUES ($1, $2, $3)
         ON CONFLICT ("documentId", "userId")
         DO UPDATE SET "role" = EXCLUDED."role"
         RETURNING id
       )
       SELECT id FROM upserted`,
      [documentId, userId, role],
    );
  }

  private async loadShareView(
    documentId: string,
    userId: string,
  ): Promise<ShareView> {
    const row = await this.shareRepo.findOne({
      where: { documentId, userId },
      relations: { user: true },
    });
    if (!row) throw new NotFoundException('Share not found');
    return this.toShareView(row);
  }

  private toShareView(row: DocumentShare): ShareView {
    return {
      id: row.id,
      userId: row.userId,
      role: row.role,
      user: this.toOwnerView(row.user),
    };
  }

  private async loadOwner(userId: string): Promise<OwnerView | null> {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    return user ? this.toOwnerView(user) : null;
  }

  private toOwnerView(user: User): OwnerView {
    return {
      id: user.id,
      firstName: user.firstName,
      avatarColor: user.avatarColor,
      lastName: user.lastName,
      email: user.email,
    };
  }
}
