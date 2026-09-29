import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Version history for documents: one row per changed block per editing
 * session, in `document_block_revisions` (see its entity for how a past
 * version is rebuilt from them).
 *
 * No backfill. A document's history starts at its next write, or at its split
 * into block rows for a document not yet split — before that there is only
 * one version to show anyway.
 *
 * Idempotent, like the migrations around it: development runs with
 * `DB_SYNCHRONIZE=true`, so this table may already exist from the entity.
 */
export class DocumentBlockRevisions1798000000000 implements MigrationInterface {
  name = 'DocumentBlockRevisions1798000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "document_block_revisions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "documentId" uuid NOT NULL,
        "blockId" character varying NOT NULL,
        "version" integer NOT NULL,
        "kind" character varying NOT NULL,
        "parentId" character varying,
        "position" double precision,
        "hasContent" boolean NOT NULL,
        "type" character varying,
        "props" jsonb,
        "content" jsonb,
        "userId" uuid,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        CONSTRAINT "PK_document_block_revisions" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_block_revisions_block"
        ON "document_block_revisions" ("documentId", "blockId", "version")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_block_revisions_version"
        ON "document_block_revisions" ("documentId", "version")
    `);

    // Probed by target table, not name — synchronize hashes its FK names.
    const existing = (await queryRunner.query(`
      SELECT 1 FROM pg_constraint
       WHERE contype = 'f'
         AND conrelid = '"document_block_revisions"'::regclass
         AND confrelid = '"documents"'::regclass
    `)) as unknown[];
    if (existing.length === 0) {
      await queryRunner.query(`
        ALTER TABLE "document_block_revisions"
          ADD CONSTRAINT "FK_document_block_revisions_document"
          FOREIGN KEY ("documentId") REFERENCES "documents"("id")
          ON DELETE CASCADE
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "document_block_revisions"`);
  }
}
