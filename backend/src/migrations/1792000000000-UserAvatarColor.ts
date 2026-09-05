import { MigrationInterface, QueryRunner } from 'typeorm';
import { AVATAR_COLORS } from '../common/avatar-colors';

/**
 * Background colour for each user's initials avatar.
 *
 * The column stays nullable and takes no default, which is what makes the
 * backfill below possible at all. An earlier draft of this gave it a NOT NULL
 * default; `synchronize` reached a developer database first, painted every
 * existing user that one colour, and left nothing for the backfill to find —
 * `IS NULL` matched no rows, and since the default was itself a palette entry
 * there was no way to tell "never drawn" from "drawn indigo". Null is the
 * honest empty state.
 *
 * Idempotent for the same reason as the migrations before it: development runs
 * `DB_SYNCHRONIZE=true`, so the column may already exist from the entity.
 */
export class UserAvatarColor1792000000000 implements MigrationInterface {
  name = 'UserAvatarColor1792000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatarColor" character varying(9)`,
    );

    // One UPDATE, not one per user: `random()` is evaluated per row, so this
    // deals a different colour to each of them in a single statement.
    await queryRunner.query(
      `UPDATE "users"
          SET "avatarColor" = ($1::varchar[])[1 + floor(random() * $2)::int]
        WHERE "avatarColor" IS NULL`,
      [[...AVATAR_COLORS], AVATAR_COLORS.length],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "avatarColor"`,
    );
  }
}
