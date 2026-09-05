import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { DocumentFolder } from '../entities/document-folder.entity';
import { FolderShare } from '../entities/folder-share.entity';
import { Document } from '../entities/document.entity';
import { User } from '../entities/user.entity';
import { ProjectsService } from '../projects/projects.service';
import {
  CreateFolderDto,
  ShareFolderDto,
  UpdateFolderDto,
} from './dto/documents.dto';
import {
  type FolderAccessLevel,
  type OwnerView,
  type ShareView,
} from './views';
import type { ShareRole } from '../entities/document-share.entity';

export interface FolderView {
  id: string;
  projectId: string;
  ownerUserId: string;
  name: string;
  owner: OwnerView | null;
  accessLevel: FolderAccessLevel;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Folders group documents and give the owner a way to share them all at once:
 * a folder share grants the same role on every document inside. The folder
 * owner implicitly has edit access to those documents too (they have to, or
 * sharing a folder would be sharing documents they cannot see) — but never
 * delete, which stays with each document's own owner.
 */
@Injectable()
export class FoldersService {
  constructor(
    @InjectRepository(DocumentFolder)
    private readonly folderRepo: Repository<DocumentFolder>,
    @InjectRepository(FolderShare)
    private readonly folderShareRepo: Repository<FolderShare>,
    @InjectRepository(Document)
    private readonly docRepo: Repository<Document>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly projectsService: ProjectsService,
  ) {}

  // ------------------------------------------------------------- access

  /** Loads the access level of every folder in a project for one user, in one
   *  batch — the list endpoint for documents needs it to resolve folder-backed
   *  access without a query per document. */
  async loadFolderLevelsForProject(
    projectId: string,
    userId: string,
  ): Promise<Map<string, FolderAccessLevel>> {
    const [folders, shareRows] = await Promise.all([
      this.folderRepo.find({ where: { projectId } }),
      this.folderShareRepo.find({ where: { userId } }),
    ]);
    const roleByFolderId = new Map<string, ShareRole>(
      shareRows.map((row) => [row.folderId, row.role]),
    );
    const levels = new Map<string, FolderAccessLevel>();
    for (const folder of folders) {
      if (folder.ownerUserId === userId) {
        levels.set(folder.id, 'owner');
      } else if (roleByFolderId.has(folder.id)) {
        levels.set(folder.id, roleByFolderId.get(folder.id)!);
      }
    }
    return levels;
  }

  /** A single folder's access level, or null when the user has none. */
  async resolveFolderAccess(
    folderId: string,
    userId: string,
  ): Promise<FolderAccessLevel | null> {
    const folder = await this.folderRepo.findOne({ where: { id: folderId } });
    if (!folder) return null;
    if (folder.ownerUserId === userId) return 'owner';
    const share = await this.folderShareRepo.findOne({
      where: { folderId, userId },
    });
    return share?.role ?? null;
  }

  /** Creating a document inside a folder needs the ability to edit it. */
  async assertCanCreateInFolder(
    projectId: string,
    folderId: string,
    userId: string,
  ): Promise<void> {
    const folder = await this.loadFolder(projectId, folderId);
    const level = await this.resolveFolderAccess(folder.id, userId);
    if (level !== 'owner' && level !== 'edit') {
      throw new BadRequestException(
        'You can add documents to this folder only if you can edit it',
      );
    }
  }

  /** The destination of a document move just has to be reachable. */
  async assertFolderAccessible(
    projectId: string,
    folderId: string,
    userId: string,
  ): Promise<void> {
    const folder = await this.loadFolder(projectId, folderId);
    const level = await this.resolveFolderAccess(folder.id, userId);
    if (!level) {
      throw new NotFoundException('Folder not found');
    }
  }

  // ---------------------------------------------------------------- CRUD

  /** The folders the user owns or has been shared into. */
  async listFolders(projectId: string, userId: string): Promise<FolderView[]> {
    await this.projectsService.findOne(projectId, userId);
    const [owned, sharedRows] = await Promise.all([
      this.folderRepo.find({ where: { projectId, ownerUserId: userId } }),
      this.folderShareRepo.find({ where: { userId }, relations: { folder: true } }),
    ]);
    const shared = sharedRows.filter(
      (row) => row.folder?.projectId === projectId,
    );
    const entries = new Map<
      string,
      { folder: DocumentFolder; level: FolderAccessLevel }
    >();
    for (const folder of owned) {
      entries.set(folder.id, { folder, level: 'owner' });
    }
    for (const row of shared) {
      const folder = row.folder!;
      const existing = entries.get(folder.id);
      if (!existing) {
        entries.set(folder.id, { folder, level: row.role });
      } else if (existing.level === 'view' && row.role === 'edit') {
        existing.level = 'edit';
      }
    }
    return this.toFolderViews([...entries.values()]);
  }

  /** Any project member can create a folder; the creator owns it. */
  async createFolder(
    projectId: string,
    dto: CreateFolderDto,
    userId: string,
  ): Promise<FolderView> {
    await this.projectsService.findOne(projectId, userId);
    const folder = await this.folderRepo.save(
      this.folderRepo.create({
        projectId,
        ownerUserId: userId,
        name: dto.name,
      }),
    );
    return this.toFolderView(
      folder,
      'owner',
      await this.loadOwner(userId),
    );
  }

  async updateFolder(
    projectId: string,
    folderId: string,
    dto: UpdateFolderDto,
    userId: string,
  ): Promise<FolderView> {
    await this.projectsService.findOne(projectId, userId);
    const folder = await this.loadFolder(projectId, folderId);
    if (folder.ownerUserId !== userId) {
      throw new NotFoundException('Folder not found');
    }
    folder.name = dto.name!;
    const saved = await this.folderRepo.save(folder);
    return this.toFolderView(saved, 'owner', await this.loadOwner(userId));
  }

  /** Owner only, and only while the folder is empty. */
  async removeFolder(
    projectId: string,
    folderId: string,
    userId: string,
  ): Promise<void> {
    await this.projectsService.findOne(projectId, userId);
    const folder = await this.loadFolder(projectId, folderId);
    if (folder.ownerUserId !== userId) {
      throw new NotFoundException('Folder not found');
    }
    const count = await this.docRepo.count({ where: { folderId: folder.id } });
    if (count > 0) {
      throw new BadRequestException(
        'Folder is not empty — move or delete its documents first',
      );
    }
    await this.folderRepo.remove(folder);
  }

  // -------------------------------------------------------------- shares

  async listFolderShares(
    projectId: string,
    folderId: string,
    userId: string,
  ): Promise<ShareView[]> {
    await this.projectsService.findOne(projectId, userId);
    const folder = await this.loadFolder(projectId, folderId);
    if (folder.ownerUserId !== userId) {
      throw new NotFoundException('Folder not found');
    }
    return this.loadShareViews(folderId);
  }

  async createFolderShare(
    projectId: string,
    folderId: string,
    dto: ShareFolderDto,
    userId: string,
  ): Promise<ShareView> {
    await this.projectsService.findOne(projectId, userId);
    const folder = await this.loadFolder(projectId, folderId);
    if (folder.ownerUserId !== userId) {
      throw new NotFoundException('Folder not found');
    }
    await this.assertShareTarget(projectId, folder.ownerUserId, dto.userId);
    await this.upsertFolderShare(folderId, dto.userId, dto.role);
    return this.loadShareView(folderId, dto.userId);
  }

  async removeFolderShare(
    projectId: string,
    folderId: string,
    targetUserId: string,
    userId: string,
  ): Promise<void> {
    await this.projectsService.findOne(projectId, userId);
    const folder = await this.loadFolder(projectId, folderId);
    if (folder.ownerUserId !== userId) {
      throw new NotFoundException('Folder not found');
    }
    await this.folderShareRepo.delete({ folderId, userId: targetUserId });
  }

  // ------------------------------------------------------------- helpers

  private async loadFolder(
    projectId: string,
    folderId: string,
  ): Promise<DocumentFolder> {
    const folder = await this.folderRepo.findOne({
      where: { id: folderId, projectId },
    });
    if (!folder) throw new NotFoundException('Folder not found');
    return folder;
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
  private async upsertFolderShare(
    folderId: string,
    userId: string,
    role: ShareRole,
  ): Promise<void> {
    // Wrapped in a CTE so the statement TypeORM sees is a SELECT — a bare
    // `INSERT ... RETURNING` comes back as [rows, count] rather than rows.
    await this.folderShareRepo.query(
      `WITH upserted AS (
         INSERT INTO folder_shares ("folderId", "userId", "role")
         VALUES ($1, $2, $3)
         ON CONFLICT ("folderId", "userId")
         DO UPDATE SET "role" = EXCLUDED."role"
         RETURNING id
       )
       SELECT id FROM upserted`,
      [folderId, userId, role],
    );
  }

  private async loadShareViews(folderId: string): Promise<ShareView[]> {
    const rows = await this.folderShareRepo.find({
      where: { folderId },
      relations: { user: true },
      order: { createdAt: 'ASC' },
    });
    return rows.map((row) => this.toShareView(row));
  }

  private async loadShareView(
    folderId: string,
    userId: string,
  ): Promise<ShareView> {
    const row = await this.folderShareRepo.findOne({
      where: { folderId, userId },
      relations: { user: true },
    });
    if (!row) throw new NotFoundException('Share not found');
    return this.toShareView(row);
  }

  private toShareView(row: FolderShare): ShareView {
    return {
      id: row.id,
      userId: row.userId,
      role: row.role,
      user: this.toOwnerView(row.user),
    };
  }

  private async toFolderViews(
    entries: { folder: DocumentFolder; level: FolderAccessLevel }[],
  ): Promise<FolderView[]> {
    const ownerIds = [...new Set(entries.map((e) => e.folder.ownerUserId))];
    const users = ownerIds.length
      ? await this.userRepo.find({ where: { id: In(ownerIds) } })
      : [];
    const ownerMap = new Map(users.map((u) => [u.id, this.toOwnerView(u)]));
    return entries.map(({ folder, level }) =>
      this.toFolderView(
        folder,
        level,
        ownerMap.get(folder.ownerUserId) ?? null,
      ),
    );
  }

  private toFolderView(
    folder: DocumentFolder,
    level: FolderAccessLevel,
    owner: OwnerView | null,
  ): FolderView {
    return {
      id: folder.id,
      projectId: folder.projectId,
      ownerUserId: folder.ownerUserId,
      name: folder.name,
      owner,
      accessLevel: level,
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt,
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
