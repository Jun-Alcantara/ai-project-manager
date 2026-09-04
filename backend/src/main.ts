import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { ErrorLogsService } from './error-logs/error-logs.service';

/**
 * Express's default json()/urlencoded() limit is 100kb — comfortably big
 * enough for a task update, but not for a document's contentJson once a
 * pasted table is in it (BlockNote's block tree has heavy per-cell
 * overhead), or for attach_task_image's base64 payload (a 5MB image is
 * ~6.7MB once base64-inflated). 15mb covers both with room to spare while
 * staying well under the app's general 25MB upload ceiling.
 */
const BODY_PARSER_LIMIT = '15mb';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    // Body parsing is wired up manually below so BODY_PARSER_LIMIT applies —
    // Nest's automatic default (bodyParser: true) would register its own
    // 100kb-limited parsers first and reject oversized requests before ours
    // ever ran. rawBody: true above still applies to these, same as it would
    // to the automatic ones.
    bodyParser: false,
  });
  app.useBodyParser('json', { limit: BODY_PARSER_LIMIT });
  app.useBodyParser('urlencoded', { extended: true, limit: BODY_PARSER_LIMIT });

  app.enableCors({
    origin: process.env.FRONTEND_URL ?? 'http://localhost:3000',
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  // Replaces Nest's default exception handling: same response bodies, but
  // every failure is logged with the request that caused it — including the
  // HttpExceptions we throw on purpose, which Nest logs nowhere.
  //
  // The service is pulled out by hand because a global filter is constructed
  // here rather than provided by Nest, so it has no injection point of its own.
  app.useGlobalFilters(new AllExceptionsFilter(app.get(ErrorLogsService)));

  // Attachments are served by UploadsController at /api/uploads/:key — an S3
  // redirect in production, a file read in local dev. There is no static
  // directory mount any more, so nothing here depends on the disk.

  await app.listen(process.env.PORT ?? 3001);
}
void bootstrap();
