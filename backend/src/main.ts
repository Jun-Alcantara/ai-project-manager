import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });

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

  // Attachments are served by UploadsController at /api/uploads/:key — an S3
  // redirect in production, a file read in local dev. There is no static
  // directory mount any more, so nothing here depends on the disk.

  await app.listen(process.env.PORT ?? 3001);
}
void bootstrap();
