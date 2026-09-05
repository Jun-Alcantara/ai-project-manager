import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Document } from '../entities/document.entity';
import { DocumentShare } from '../entities/document-share.entity';
import { User } from '../entities/user.entity';
import { ProjectsService } from '../projects/projects.service';
import { FoldersService } from './folders.service';
import {
  CreateDocumentDto,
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
  /** The BlockNote block tree, and the anchor store for line comments. */
  contentJson: unknown[] | null;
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
    @InjectRepository(DocumentShare)
    private readonly shareRepo: Repository<DocumentShare>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly projectsService: ProjectsService,
    private readonly folders: FoldersService,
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
        const level = this.resolveListLevel(
          doc,
          userId,
          directs,
          folderLevels,
        );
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
    return this.toDetailView(
      doc,
      await this.loadOwner(doc.ownerUserId),
      level,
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
      await this.folders.assertCanCreateInFolder(projectId, dto.folderId, userId);
    }
    const doc = await this.docRepo.save(
      this.docRepo.create({
        projectId,
        folderId: dto.folderId ?? null,
        ownerUserId: userId,
        title: dto.title,
        content: dto.content ?? null,
        contentJson: dto.contentJson ?? null,
      }),
    );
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
    if (patch.content !== undefined) doc.content = patch.content;
    if (patch.contentJson !== undefined) doc.contentJson = patch.contentJson;
    // A markdown-only writer has replaced the body, so the stored block
    // document is now stale — drop it and let the editor reparse.
    if (patch.content !== undefined && patch.contentJson === undefined) {
      doc.contentJson = null;
    }

    const saved = await this.docRepo.save(doc);
    return this.toView(saved, await this.loadOwner(doc.ownerUserId), level);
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

  private async loadOwners(
    docs: Document[],
  ): Promise<Map<string, OwnerView>> {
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
  ): DocumentDetailView {
    return {
      ...this.toView(doc, owner, level),
      content: doc.content,
      contentJson: doc.contentJson,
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
