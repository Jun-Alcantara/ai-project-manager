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
import { BlockNoteMarkdownService } from './blocknote-markdown.service';
import {
  applyBlockOps,
  buildTree,
  flattenTree,
  type BlockNode,
  type BlockOp,
  type BlockRow,
} from './block-tree';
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
  updatedAt: Date;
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
    @InjectRepository(DocumentShare)
    private readonly shareRepo: Repository<DocumentShare>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly projectsService: ProjectsService,
    private readonly folders: FoldersService,
    private readonly markdown: BlockNoteMarkdownService,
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
      await this.replaceBody(manager, created, tree);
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
      const locked = await this.lockDocument(manager, doc.id);
      locked.title = doc.title;
      locked.folderId = doc.folderId;
      if (tree) {
        await this.replaceBody(manager, locked, tree);
        return locked;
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

    return this.dataSource.transaction(async (manager) => {
      const { doc: locked, rows } = await this.loadBody(manager, doc.id);
      const version = locked.version + 1;
      const result = applyBlockOps(rows, ops, version);
      if ('conflicts' in result) {
        throw new ConflictException({
          message: 'Some blocks were changed by someone else',
          conflicts: result.conflicts,
          version: locked.version,
        });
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
      const written = new Map(result.upserts.map((row) => [row.id, row]));
      const finalRows = [
        ...rows.filter((row) => !deleted.has(row.id) && !written.has(row.id)),
        ...result.upserts,
      ];
      locked.content = await this.markdown.toMarkdown(buildTree(finalRows));
      locked.version = version;
      const saved = await manager.save(locked);

      return {
        version,
        blockVersions: Object.fromEntries(
          result.upserts.map((row) => [row.id, row.version]),
        ),
        deleted: result.deletes,
        updatedAt: saved.updatedAt,
      };
    });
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
      const rows = flattenTree(tree, 1);
      await manager.delete(DocumentBlock, { documentId });
      if (rows.length > 0) {
        await manager.insert(DocumentBlock, this.toEntities(documentId, rows));
      }
      // Raw, so a read that happens to do the split does not bump updatedAt.
      await manager.query(
        `UPDATE "documents" SET "version" = 1, "contentJson" = NULL WHERE "id" = $1`,
        [documentId],
      );
      doc.version = 1;
      doc.contentJson = null;
      return { doc, rows };
    }

    const rows = await manager.find(DocumentBlock, { where: { documentId } });
    return { doc, rows: rows.map((row) => this.toRow(row)) };
  }

  /** Replaces every block of the body and rebuilds its markdown copy. */
  private async replaceBody(
    manager: EntityManager,
    doc: Document,
    tree: BlockNode[],
  ): Promise<void> {
    const version = doc.version + 1;
    const rows = flattenTree(tree, version);
    await manager.delete(DocumentBlock, { documentId: doc.id });
    if (rows.length > 0) {
      await manager.insert(DocumentBlock, this.toEntities(doc.id, rows));
    }
    doc.content = await this.markdown.toMarkdown(buildTree(rows));
    doc.contentJson = null;
    doc.version = version;
    await manager.save(doc);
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
