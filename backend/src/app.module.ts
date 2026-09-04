import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { RolesModule } from './roles/roles.module';
import { UsersModule } from './users/users.module';
import { GitModule } from './git/git.module';
import { RepositoriesModule } from './repositories/repositories.module';
import { ProjectsModule } from './projects/projects.module';
import { AiModule } from './ai/ai.module';
import { KanbanModule } from './kanban/kanban.module';
import { DocumentsModule } from './documents/documents.module';
import { SlackModule } from './slack/slack.module';
import { McpModule } from './ai/mcp/mcp.module';
import { UploadsModule } from './uploads/uploads.module';
import { EventsModule } from './events/events.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ErrorLogsModule } from './error-logs/error-logs.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get<string>('DB_HOST', 'localhost'),
        port: configService.get<number>('DB_PORT', 5432),
        username: configService.get<string>('DB_USERNAME', 'jun'),
        password: configService.get<string>('DB_PASSWORD', ''),
        database: configService.get<string>(
          'DB_DATABASE',
          'ai-project-manager',
        ),
        // Render terminates TLS on its internal network, but an external
        // connection string needs this on.
        ssl:
          configService.get<string>('DB_SSL') === 'true'
            ? { rejectUnauthorized: false }
            : undefined,
        autoLoadEntities: true,
        // Off by default now that migrations exist. Leaving it on lets a stray
        // entity edit silently drop a column in production.
        synchronize: configService.get<string>('DB_SYNCHRONIZE') === 'true',
        migrations: [__dirname + '/migrations/*{.ts,.js}'],
        migrationsRun:
          configService.get<string>('DB_MIGRATIONS_RUN', 'true') === 'true',
      }),
    }),
    // Before AuthModule and UsersModule — both depend on RolesService, and the
    // seeding in its onModuleInit has to have run before the first request.
    RolesModule,
    AuthModule,
    UsersModule,
    GitModule,
    RepositoriesModule,
    ProjectsModule,
    AiModule,
    KanbanModule,
    DocumentsModule,
    SlackModule,
    McpModule,
    UploadsModule,
    EventsModule,
    NotificationsModule,
    ErrorLogsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
