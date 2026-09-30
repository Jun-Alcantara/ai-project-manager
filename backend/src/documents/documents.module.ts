import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Document } from '../entities/document.entity';
import { DocumentBlock } from '../entities/document-block.entity';
import { DocumentBlockRevision } from '../entities/document-block-revision.entity';
import { DocumentFolder } from '../entities/document-folder.entity';
import { DocumentShare } from '../entities/document-share.entity';
import { FolderShare } from '../entities/folder-share.entity';
import { User } from '../entities/user.entity';
import { ProjectsModule } from '../projects/projects.module';
import { DocumentsController } from './documents.controller';
import { FoldersController } from './folders.controller';
import { DocumentsService } from './documents.service';
import { FoldersService } from './folders.service';
import { BlockNoteMarkdownService } from './blocknote-markdown.service';
import { InlineImagesService } from './inline-images.service';
import { DocumentHistoryCleanupService } from './document-history-cleanup.service';
import { UploadsModule } from '../uploads/uploads.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Document,
      DocumentBlock,
      DocumentBlockRevision,
      DocumentFolder,
      DocumentShare,
      FolderShare,
      User,
    ]),
    ProjectsModule,
    UploadsModule,
  ],
  // Order matters: FoldersController first, so the literal "folders" routes
  // are registered before the parameterized ":documentId" and win.
  controllers: [FoldersController, DocumentsController],
  providers: [
    DocumentsService,
    FoldersService,
    BlockNoteMarkdownService,
    InlineImagesService,
    DocumentHistoryCleanupService,
  ],
  exports: [DocumentsService, FoldersService],
})
export class DocumentsModule {}
