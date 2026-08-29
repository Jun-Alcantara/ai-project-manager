import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The Documents feature: folders, documents (with the same dual markdown +
 * BlockNote-json storage a kanban task body has), and per-document /
 * per-folder shares. A line reference in a future comment feature is a
 * BlockNote block id inside `documents.contentJson` — the markdown column is
 * lossy and must never be used as an anchor.
 *
 * Written to be idempotent, which is not decoration. Development runs with
 * `DB_SYNCHRONIZE=true` while production runs migrations with synchronize off,
 * so a developer's database already has this shape from the entities by the
 * time the migration reaches it. Every statement here therefore has to be safe
 * against a database that is already partly or wholly there — which is why the
 * UNIQUE constraints and foreign keys (neither has `IF NOT EXISTS`) are
 * guarded by `pg_constraint` probes.
 */
export class Documents1788000000000 implements MigrationInterface {
  name = 'Documents1788000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "document_folders" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" uuid NOT NULL,
        "ownerUserId" uuid NOT NULL,
        "name" character varying NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_document_folders" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_document_folders_projectId"
        ON "document_folders" ("projectId")
    `);
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_document_folders_project',
      `ALTER TABLE "document_folders"
         ADD CONSTRAINT "FK_document_folders_project"
         FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE`,
    );
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_document_folders_owner',
      `ALTER TABLE "document_folders"
         ADD CONSTRAINT "FK_document_folders_owner"
         FOREIGN KEY ("ownerUserId") REFERENCES "users"("id") ON DELETE CASCADE`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "documents" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" uuid NOT NULL,
        "folderId" uuid,
        "ownerUserId" uuid NOT NULL,
        "title" character varying NOT NULL,
        "content" text,
        "contentJson" jsonb,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_documents" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_documents_projectId"
        ON "documents" ("projectId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_documents_folderId"
        ON "documents" ("folderId")
    `);
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_documents_project',
      `ALTER TABLE "documents"
         ADD CONSTRAINT "FK_documents_project"
         FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE`,
    );
    // Deleting a folder leaves its documents behind, back at the root.
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_documents_folder',
      `ALTER TABLE "documents"
         ADD CONSTRAINT "FK_documents_folder"
         FOREIGN KEY ("folderId") REFERENCES "document_folders"("id") ON DELETE SET NULL`,
    );
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_documents_owner',
      `ALTER TABLE "documents"
         ADD CONSTRAINT "FK_documents_owner"
         FOREIGN KEY ("ownerUserId") REFERENCES "users"("id") ON DELETE CASCADE`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "document_shares" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "documentId" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "role" character varying NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_document_shares" PRIMARY KEY ("id")
      )
    `);
    await this.addConstraintIfMissing(
      queryRunner,
      'UQ_document_share',
      `ALTER TABLE "document_shares"
         ADD CONSTRAINT "UQ_document_share" UNIQUE ("documentId", "userId")`,
    );
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_document_shares_documentId"
        ON "document_shares" ("documentId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_document_shares_userId"
        ON "document_shares" ("userId")
    `);
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_document_shares_document',
      `ALTER TABLE "document_shares"
         ADD CONSTRAINT "FK_document_shares_document"
         FOREIGN KEY ("documentId") REFERENCES "documents"("id") ON DELETE CASCADE`,
    );
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_document_shares_user',
      `ALTER TABLE "document_shares"
         ADD CONSTRAINT "FK_document_shares_user"
         FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "folder_shares" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "folderId" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "role" character varying NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_folder_shares" PRIMARY KEY ("id")
      )
    `);
    await this.addConstraintIfMissing(
      queryRunner,
      'UQ_folder_share',
      `ALTER TABLE "folder_shares"
         ADD CONSTRAINT "UQ_folder_share" UNIQUE ("folderId", "userId")`,
    );
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_folder_shares_folderId"
        ON "folder_shares" ("folderId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_folder_shares_userId"
        ON "folder_shares" ("userId")
    `);
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_folder_shares_folder',
      `ALTER TABLE "folder_shares"
         ADD CONSTRAINT "FK_folder_shares_folder"
         FOREIGN KEY ("folderId") REFERENCES "document_folders"("id") ON DELETE CASCADE`,
    );
    await this.addForeignKeyIfMissing(
      queryRunner,
      'FK_folder_shares_user',
      `ALTER TABLE "folder_shares"
         ADD CONSTRAINT "FK_folder_shares_user"
         FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "folder_shares"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "document_shares"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "documents"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "document_folders"`);
  }

  private async addForeignKeyIfMissing(
    queryRunner: QueryRunner,
    name: string,
    statement: string,
  ): Promise<void> {
    const existing = (await queryRunner.query(
      `SELECT 1 FROM pg_constraint WHERE conname = $1`,
      [name],
    )) as unknown;
    if (Array.isArray(existing) && existing.length === 0) {
      await queryRunner.query(statement);
    }
  }

  private async addConstraintIfMissing(
    queryRunner: QueryRunner,
    name: string,
    statement: string,
  ): Promise<void> {
    const existing = (await queryRunner.query(
      `SELECT 1 FROM pg_constraint WHERE conname = $1`,
      [name],
    )) as unknown;
    if (Array.isArray(existing) && existing.length === 0) {
      await queryRunner.query(statement);
    }
  }
}
