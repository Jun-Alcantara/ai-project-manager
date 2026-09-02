import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SlackWorkspace } from '../entities/slack-workspace.entity';
import { SlackNotificationPreference } from '../entities/slack-notification-preference.entity';
import { SlackNotifierService } from './slack-notifier.service';

/**
 * A deliberate leaf. Imported by both `SlackModule` and `NotificationsModule`
 * so that neither has to import the other:
 *
 *   SlackModule -> AiModule -> KanbanModule -> NotificationsModule
 *
 * That chain already exists, so a `NotificationsModule -> SlackModule` edge
 * would be a cycle and Nest would refuse to boot. Do not add feature modules
 * to `imports` here — `ConfigModule` is global and TypeORM features are local,
 * which is exactly why this stays acyclic.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([SlackWorkspace, SlackNotificationPreference]),
  ],
  providers: [SlackNotifierService],
  exports: [SlackNotifierService],
})
export class SlackNotifierModule {}
