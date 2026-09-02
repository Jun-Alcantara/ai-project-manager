import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Per-user Slack delivery settings for a project: the on/off toggle, plus the
 * verified Slack account to deliver to when someone's login email does not
 * match their Slack email.
 *
 * Idempotent for the same reason as `1788000000000-Documents.ts`: development
 * runs `DB_SYNCHRONIZE=true`, so a developer's database already has this shape
 * from the entity by the time the migration reaches it. The UNIQUE constraint
 * and the foreign keys have no `IF NOT EXISTS` form and are guarded by
 * `pg_constraint` probes instead.
 */
export class SlackNotificationPreferences1789000000000
  implements MigrationInterface
{
  name = 'SlackNotificationPreferences1789000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "slack_notification_preferences" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "projectId" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "dmEnabled" boolean NOT NULL DEFAULT true,
        "slackUserId" character varying,
        "slackWorkspaceId" character varying,
        "verifiedEmail" character varying,
        "slackUserName" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_slack_notification_preferences" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_slack_notification_preferences_projectId"
        ON "slack_notification_preferences" ("projectId")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_slack_notification_preferences_userId"
        ON "slack_notification_preferences" ("userId")
    `);

    await this.addConstraintIfMissing(
      queryRunner,
      'UQ_slack_notification_preferences_project_user',
      `ALTER TABLE "slack_notification_preferences"
         ADD CONSTRAINT "UQ_slack_notification_preferences_project_user"
         UNIQUE ("projectId", "userId")`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_slack_notification_preferences_project',
      `ALTER TABLE "slack_notification_preferences"
         ADD CONSTRAINT "FK_slack_notification_preferences_project"
         FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE`,
    );
    await this.addConstraintIfMissing(
      queryRunner,
      'FK_slack_notification_preferences_user',
      `ALTER TABLE "slack_notification_preferences"
         ADD CONSTRAINT "FK_slack_notification_preferences_user"
         FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS "slack_notification_preferences"`,
    );
  }

  private async addConstraintIfMissing(
    queryRunner: QueryRunner,
    name: string,
    sql: string,
  ): Promise<void> {
    const existing = await queryRunner.query(
      `SELECT 1 FROM pg_constraint WHERE conname = $1`,
      [name],
    );
    if (existing.length === 0) {
      await queryRunner.query(sql);
    }
  }
}
