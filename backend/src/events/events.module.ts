import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { ProjectsModule } from '../projects/projects.module';
import { RealtimeController } from './realtime.controller';
import { RealtimeService } from './realtime.service';
import { AiRunsService } from './ai-runs.service';

/**
 * The app's push transport. Everything that wants to tell a browser something
 * happened goes through `RealtimeService`; nothing here depends on kanban or
 * notifications, so both can depend on this without a cycle.
 */
@Module({
  imports: [
    ProjectsModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: '7d' },
      }),
    }),
  ],
  controllers: [RealtimeController],
  providers: [RealtimeService, AiRunsService],
  exports: [RealtimeService, AiRunsService],
})
export class EventsModule {}
