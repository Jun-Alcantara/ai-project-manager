import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A document body as one row per BlockNote block, so a save can send only the
 * blocks that changed rather than the whole tree.
 *
 * No data is moved here. A document keeps its old `contentJson` until it is
 * next opened or saved, and the service splits it into rows then (a document
 * still at `version` 0 has not been split). Doing it lazily means one code path
 * serves every database — including a developer's, where `DB_SYNCHRONIZE=true`
 * has already created this table from the entity by the time this runs, and a
 * data step keyed to the migration would be skipped or run twice.
 *
 * Idempotent, like the migrations around it, and for that same reason.
 */
export class DocumentBlocks1797000000000 implements MigrationInterface {
  name = 'DocumentBlocks1797000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "documents"
        ADD COLUMN IF NOT EXISTS "version" integer NOT NULL DEFAULT 0
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "document_blocks" (
        "documentId" uuid NOT NULL,
        "id" character varying NOT NULL,
        "parentId" character varying,
        "position" double precision NOT NULL,
        "type" character varying NOT NULL,
        "props" jsonb NOT NULL DEFAULT '{}',
        "content" jsonb,
        "version" integer NOT NULL,
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_document_blocks" PRIMARY KEY ("documentId", "id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_document_blocks_siblings"
        ON "document_blocks" ("documentId", "parentId", "position")
    `);

    // Probed by target table rather than by name: synchronize names its
    // foreign keys with a hash, so a name check would add a second one.
    const existing = (await queryRunner.query(`
      SELECT 1 FROM pg_constraint
       WHERE contype = 'f'
         AND conrelid = '"document_blocks"'::regclass
         AND confrelid = '"documents"'::regclass
    `)) as unknown[];
    if (existing.length === 0) {
      await queryRunner.query(`
        ALTER TABLE "document_blocks"
          ADD CONSTRAINT "FK_document_blocks_document"
          FOREIGN KEY ("documentId") REFERENCES "documents"("id")
          ON DELETE CASCADE
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Documents split since the up keep only their markdown `content` once
    // the rows are gone; `contentJson` was nulled when they were split.
    await queryRunner.query(`DROP TABLE IF EXISTS "document_blocks"`);
    await queryRunner.query(
      `ALTER TABLE "documents" DROP COLUMN IF EXISTS "version"`,
    );
  }
}
