import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Document } from '../entities/document.entity';
import { DocumentFolder } from '../entities/document-folder.entity';
import { DocumentShare } from '../entities/document-share.entity';
import { FolderShare } from '../entities/folder-share.entity';
import { User } from '../entities/user.entity';
import { ProjectsModule } from '../projects/projects.module';
import { DocumentsController } from './documents.controller';
import { FoldersController } from './folders.controller';
import { DocumentsService } from './documents.service';
import { FoldersService } from './folders.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Document,
      DocumentFolder,
      DocumentShare,
      FolderShare,
      User,
    ]),
    ProjectsModule,
  ],
  // Order matters: FoldersController first, so the literal "folders" routes
  // are registered before the parameterized ":documentId" and win.
  controllers: [FoldersController, DocumentsController],
  providers: [DocumentsService, FoldersService],
  exports: [DocumentsService, FoldersService],
})
export class DocumentsModule {}
