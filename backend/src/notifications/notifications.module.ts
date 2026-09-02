import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Notification } from '../entities/notification.entity';
import { ProjectMember } from '../entities/project-member.entity';
import { EventsModule } from '../events/events.module';
import { SlackNotifierModule } from '../slack/slack-notifier.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Notification, ProjectMember]),
    EventsModule,
    // The leaf Slack module, NOT SlackModule. Importing SlackModule here would
    // close the cycle SlackModule -> AiModule -> KanbanModule -> this module,
    // and Nest would refuse to boot.
    SlackNotifierModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: '7d' },
      }),
    }),
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
