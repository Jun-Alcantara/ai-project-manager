import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { AiModule } from '../ai/ai.module';
import { SlackWorkspace } from '../entities/slack-workspace.entity';
import { SlackNotificationPreference } from '../entities/slack-notification-preference.entity';
import { ChatSession } from '../entities/chat-session.entity';
import { Project } from '../entities/project.entity';
import { SlackController } from './slack.controller';
import { SlackOAuthController } from './slack-oauth.controller';
import { SlackProjectController } from './slack-project.controller';
import { SlackService } from './slack.service';
import { SlackNotifierModule } from './slack-notifier.module';
import { SlackSigningGuard } from './slack-signing.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SlackWorkspace,
      SlackNotificationPreference,
      ChatSession,
      Project,
    ]),
    AuthModule,
    AiModule,
    SlackNotifierModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: '7d' },
      }),
    }),
  ],
  controllers: [SlackController, SlackOAuthController, SlackProjectController],
  providers: [SlackService, SlackSigningGuard],
})
export class SlackModule {}
