import 'reflect-metadata';
import { config } from 'dotenv';
import { DataSource } from 'typeorm';

config();

/**
 * The DataSource the TypeORM CLI uses — `npm run migration:generate` and
 * `migration:run` both read this file. The app itself does not import it; its
 * connection is configured in `app.module.ts` from the same env vars.
 *
 * Both must stay in agreement about which entities and migrations exist, which
 * is why entities are pulled from the barrel rather than listed twice.
 */
export default new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'jun',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_DATABASE ?? 'ai-project-manager',
  ssl:
    process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  // Globbed rather than imported from the barrel: `entities/index.ts` also
  // exports plain values (role name constants), which the CLI cannot type.
  entities: ['src/entities/*.entity.ts'],
  migrations: ['src/migrations/*.ts'],
  synchronize: false,
});
