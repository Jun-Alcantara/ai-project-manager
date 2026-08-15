import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Must run before any other migration: `task_embedding_chunks.embedding` is a
 * `vector` column, and the type does not exist until the extension is
 * installed. Previously nothing created it — the embedding service created the
 * HNSW index and logged a warning when that failed, which meant semantic
 * search degraded silently on a fresh database.
 *
 * On Render the app's database user owns its database, so CREATE EXTENSION
 * succeeds. On a managed instance where it does not, run this statement once
 * as a superuser and the migration becomes a no-op.
 */
export class EnablePgvector1755000000000 implements MigrationInterface {
  name = 'EnablePgvector1755000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS vector`);
  }

  public async down(): Promise<void> {
    // Deliberately not dropped: other tables depend on the type, and dropping
    // an extension out from under them is never what a rollback wants.
  }
}
