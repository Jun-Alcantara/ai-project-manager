import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WebClient } from '@slack/web-api';
import * as crypto from 'crypto';
import { SlackWorkspace } from '../entities/slack-workspace.entity';
import { ChatSession } from '../entities/chat-session.entity';
import { Project } from '../entities/project.entity';
import { AiService } from '../ai/ai.service';

const ALGORITHM = 'aes-256-gcm';

interface SlackAppMentionEvent {
  type: 'app_mention';
  user: string;
  text: string;
  ts: string;
  channel: string;
  thread_ts?: string;
  team: string;
  event_ts: string;
}

interface SlackMessageEvent {
  type: 'message';
  user: string;
  text: string;
  ts: string;
  channel: string;
  thread_ts?: string;
  team?: string;
  event_ts: string;
  subtype?: string;
  channel_type?: string;
}

type SlackEvent = SlackAppMentionEvent | SlackMessageEvent;

interface SlackEventPayload {
  token: string;
  team_id: string;
  api_app_id: string;
  event: SlackEvent;
  type: 'event_callback';
  event_id: string;
  event_time: number;
}

interface SlackUrlVerificationPayload {
  token: string;
  challenge: string;
  type: 'url_verification';
}

export type SlackRequestBody = SlackEventPayload | SlackUrlVerificationPayload;

@Injectable()
export class SlackService {
  private readonly logger = new Logger(SlackService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly aiService: AiService,
    @InjectRepository(SlackWorkspace)
    private readonly slackWorkspaceRepo: Repository<SlackWorkspace>,
    @InjectRepository(ChatSession)
    private readonly sessionRepo: Repository<ChatSession>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
  ) {}

  handleEvent(body: SlackRequestBody): { challenge?: string } | void {
    if (body.type === 'url_verification') {
      return { challenge: body.challenge };
    }

    if (body.type === 'event_callback') {
      const event = body.event;

      if (event.type === 'app_mention') {
        void this.processMessage(body).catch((err) => {
          this.logger.error(
            `Failed to process Slack mention: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
      } else if (event.type === 'message') {
        // Skip bot messages and non-thread messages
        if (event.subtype || !event.thread_ts) return;
        void this.processMessage(body).catch((err) => {
          this.logger.error(
            `Failed to process Slack thread reply: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
      }
    }

    return;
  }

  private async processMessage(payload: SlackEventPayload): Promise<void> {
    const event = payload.event;
    const teamId = payload.team_id;
    const isMention = event.type === 'app_mention';

    const workspace = await this.slackWorkspaceRepo.findOne({
      where: { teamId, isActive: true },
    });

    if (!workspace) {
      this.logger.warn(`No active workspace found for team ${teamId}`);
      return;
    }

    const botToken = this.decryptToken(workspace.accessTokenEncrypted);
    const slackClient = new WebClient(botToken);

    // Look up the Slack user's name
    let slackUserName = event.user;
    try {
      const userInfo = await slackClient.users.info({ user: event.user });
      slackUserName =
        userInfo.user?.real_name ?? userInfo.user?.name ?? event.user;
    } catch {
      this.logger.warn(`Could not fetch Slack user info for ${event.user}`);
    }

    // Find the project directly from the workspace
    const project = await this.projectRepo.findOne({
      where: { id: workspace.projectId },
    });

    if (!project) {
      this.logger.warn(
        `No project found for workspace ${workspace.id} — cannot process Slack message`,
      );
      return;
    }

    // Strip bot mention from text (app_mention only; message events are plain text)
    const cleanedText = isMention
      ? event.text.replace(/<@[A-Z0-9]+>\s*/g, '').trim()
      : event.text.trim();

    if (!cleanedText) {
      if (isMention) {
        await slackClient.chat.postMessage({
          channel: event.channel,
          thread_ts: event.thread_ts,
          text: "Hi! I'm your AI project assistant. Ask me anything about your project, or mention me with a question.",
        });
      }
      return;
    }

    // Find or create session
    let session: ChatSession | null = null;

    // For thread replies, look up existing session by channel+thread_ts
    if (event.thread_ts) {
      session = await this.sessionRepo.findOne({
        where: {
          projectId: project.id,
          slackChannelId: event.channel,
          slackThreadTs: event.thread_ts,
        },
      });
    }

    // Only create a new session for @mentions or thread replies to existing sessions
    if (!session) {
      // For plain messages without a thread match, don't create a session
      if (!isMention) {
        this.logger.debug('Ignoring non-thread message without @mention');
        return;
      }

      const title =
        cleanedText.slice(0, 100) + (cleanedText.length > 100 ? '…' : '');

      session = this.sessionRepo.create({
        projectId: project.id,
        title,
        agentId: 'slack-assistant',
        source: 'slack',
        slackChannelId: event.channel,
        slackThreadTs: event.thread_ts ?? null,
      });
      await this.sessionRepo.save(session);
    }

    // Post loading indicator
    const loadingMsg = await slackClient.chat.postMessage({
      channel: event.channel,
      thread_ts: event.thread_ts,
      text: '_Thinking…_',
    });
    const loadingTs = loadingMsg.ts;

    // Stream AI response
    let fullResponse = '';
    let lastUpdateTs: string | undefined;

    try {
      for await (const streamEvent of this.aiService.streamChat(
        session.id,
        project.id,
        cleanedText,
        {
          slackUserId: event.user,
          slackUserName,
          slackMessageTs: event.ts,
        },
      )) {
        if (streamEvent.type === 'text') {
          fullResponse += streamEvent.content;

          // Pseudo-streaming: update the Slack message periodically
          if (loadingTs) {
            const now = Date.now();
            if (
              !lastUpdateTs ||
              now - new Date(lastUpdateTs).getTime() > 1500
            ) {
              try {
                await slackClient.chat.update({
                  channel: event.channel,
                  ts: loadingTs,
                  text: fullResponse + '\n\n_..._',
                });
                lastUpdateTs = new Date().toISOString();
              } catch {
                // Update may fail if message was deleted; ignore
              }
            }
          }
        }
      }
    } catch (err) {
      this.logger.error(
        `AI stream failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      fullResponse =
        'Sorry, I encountered an error while processing your request. Please try again.';
    }

    // Post final response
    if (fullResponse) {
      if (loadingTs) {
        try {
          await slackClient.chat.update({
            channel: event.channel,
            ts: loadingTs,
            text: fullResponse,
          });
        } catch {
          // If update fails, post a new message
          await slackClient.chat.postMessage({
            channel: event.channel,
            thread_ts: event.thread_ts,
            text: fullResponse,
          });
        }
      } else {
        await slackClient.chat.postMessage({
          channel: event.channel,
          thread_ts: event.thread_ts,
          text: fullResponse,
        });
      }
    }
  }

  getAuthorizationUrl(state: string): string {
    const clientId = this.configService.get<string>('SLACK_CLIENT_ID');
    const redirectUri =
      this.configService.get<string>('SLACK_REDIRECT_URI') ??
      this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000') +
        '/api/slack/oauth/callback';

    const userScopes = '';
    const botScopes = [
      'app_mentions:read',
      'chat:write',
      'channels:history',
      'channels:read',
      'team:read',
      'users:read',
    ].join(',');

    const params = new URLSearchParams({
      client_id: clientId!,
      scope: botScopes,
      user_scope: userScopes,
      redirect_uri: redirectUri,
      state,
    });

    return `https://slack.com/oauth/v2/authorize?${params.toString()}`;
  }

  async handleOAuthCallback(
    code: string,
    projectId: string,
  ): Promise<SlackWorkspace> {
    const clientId = this.configService.get<string>('SLACK_CLIENT_ID');
    const clientSecret = this.configService.get<string>('SLACK_CLIENT_SECRET');
    const redirectUri =
      this.configService.get<string>('SLACK_REDIRECT_URI') ??
      this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000') +
        '/api/slack/oauth/callback';

    const response = await fetch('https://slack.com/api/oauth.v2.access', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientId!,
        client_secret: clientSecret!,
        code,
        redirect_uri: redirectUri,
      }).toString(),
    });

    const data = (await response.json()) as {
      ok: boolean;
      error?: string;
      access_token?: string;
      team?: { id: string; name: string };
      bot_user_id?: string;
      scope?: string;
    };

    if (!data.ok || !data.access_token) {
      throw new BadRequestException(
        data.error ?? 'Failed to exchange Slack OAuth code',
      );
    }

    const encrypted = this.encryptToken(data.access_token);
    const scopes = (data.scope ?? '').split(',').filter(Boolean);

    let workspace = await this.slackWorkspaceRepo.findOne({
      where: { projectId, teamId: data.team!.id },
    });

    if (workspace) {
      workspace.accessTokenEncrypted = encrypted;
      workspace.teamName = data.team!.name;
      workspace.botUserId = data.bot_user_id ?? workspace.botUserId;
      workspace.scopes = scopes;
      workspace.isActive = true;
    } else {
      workspace = this.slackWorkspaceRepo.create({
        projectId,
        teamId: data.team!.id,
        teamName: data.team!.name,
        accessTokenEncrypted: encrypted,
        botUserId: data.bot_user_id ?? '',
        scopes,
      });
    }

    return this.slackWorkspaceRepo.save(workspace);
  }

  async getWorkspaces(projectId: string): Promise<SlackWorkspace[]> {
    return this.slackWorkspaceRepo.find({
      where: { projectId },
      order: { createdAt: 'DESC' },
    });
  }

  async disconnectWorkspace(
    workspaceId: string,
    projectId: string,
  ): Promise<void> {
    const workspace = await this.slackWorkspaceRepo.findOne({
      where: { id: workspaceId, projectId },
    });
    if (workspace) {
      await this.slackWorkspaceRepo.remove(workspace);
    }
  }

  private encryptToken(token: string): string {
    const key = Buffer.from(
      this.configService.get<string>(
        'ENCRYPTION_KEY',
        'default-key-32chars!!!',
      ),
      'utf8',
    );
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(ALGORITHM, key.slice(0, 32), iv);

    const encrypted = Buffer.concat([
      cipher.update(token, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    const result = Buffer.concat([iv, authTag, encrypted]);
    return result.toString('base64');
  }

  decryptToken(encrypted: string): string {
    const key = Buffer.from(
      this.configService.get<string>(
        'ENCRYPTION_KEY',
        'default-key-32chars!!!',
      ),
      'utf8',
    );
    const data = Buffer.from(encrypted, 'base64');

    const iv = data.subarray(0, 16);
    const authTag = data.subarray(16, 32);
    const ciphertext = data.subarray(32);

    const decipher = crypto.createDecipheriv(ALGORITHM, key.slice(0, 32), iv);
    decipher.setAuthTag(authTag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
  }
}
