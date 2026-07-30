import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { ServerResponse } from 'http';
import { AppModule } from './app.module';
import { UploadsService } from './uploads/uploads.service';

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

  // Attachments embedded in task descriptions. Uploads are content-type
  // checked on the way in; nosniff keeps the browser from reinterpreting one.
  app.useStaticAssets(app.get(UploadsService).getStorageDir(), {
    prefix: '/uploads/',
    index: false,
    setHeaders: (res: ServerResponse) =>
      res.setHeader('X-Content-Type-Options', 'nosniff'),
  });

  await app.listen(process.env.PORT ?? 3001);
}
void bootstrap();
