import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ChatSession } from '../entities/chat-session.entity';
import { ChatMessage } from '../entities/chat-message.entity';
import { Project } from '../entities/project.entity';
import { AiService } from './ai.service';
import { FeatureDocumentationService } from './feature-documentation.service';
import { ChatController } from './chat.controller';
import { ProjectContextController } from './project-context.controller';
import { ProjectFeaturesController } from './project-features.controller';
import { FeatureDocumentationController } from './feature-documentation.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([ChatSession, ChatMessage, Project]),
    AuthModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: '7d' },
      }),
    }),
  ],
  controllers: [
    ChatController,
    ProjectContextController,
    ProjectFeaturesController,
    FeatureDocumentationController,
  ],
  providers: [AiService, FeatureDocumentationService],
  exports: [AiService],
})
export class AiModule {}
