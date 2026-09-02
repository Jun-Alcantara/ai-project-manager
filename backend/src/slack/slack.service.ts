import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { WebClient } from '@slack/web-api';
import * as crypto from 'crypto';
import { SlackWorkspace } from '../entities/slack-workspace.entity';
import { ChatSession } from '../entities/chat-session.entity';
import { Project } from '../entities/project.entity';
import { SlackNotificationPreference } from '../entities/slack-notification-preference.entity';
import { AiService } from '../ai/ai.service';

const ALGORITHM = 'aes-256-gcm';

const SLACK_SESSION_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
const SLACK_SESSION_WARNING_AT_MS = 7 * 60 * 1000; // warning at 7 minutes (3 min before expiry)

const WARNING_MESSAGE =
  '💡 This conversation will be cleared after 3 minutes of inactivity. ' +
  'Use `/aijoe endconversation` to end it now.';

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

export interface SlackSlashCommandPayload {
  command: string;
  text: string;
  channel_id: string;
  channel_name: string;
  user_id: string;
  user_name: string;
  team_id: string;
  team_domain: string;
  trigger_id: string;
  response_url: string;
}

/** A connected workspace as the client may see it — no bot token. */
export type SlackWorkspaceSummary = Omit<
  SlackWorkspace,
  'accessTokenEncrypted' | 'project'
>;

/**
 * What the Slack Notification card renders from.
 *
 * `state` is deliberately five-valued rather than a boolean "matched". The
 * difference between "we checked and found nothing" and "we could not check"
 * is the whole difference between a person needing to link their account and a
 * Super Admin needing to reconnect the workspace, and collapsing the two makes
 * the card tell the wrong person to do something.
 */
export type SlackNotificationState =
  /** A verified manual link exists. */
  | 'linked'
  /** Their login email resolves to a Slack account in a connected workspace. */
  | 'matched'
  /** We asked Slack and their login email is not in any connected workspace. */
  | 'unmatched'
  /** No connected workspace's token carries `users:read.email`. */
  | 'unavailable'
  /** The project has no active workspace at all. */
  | 'no_workspace';

export interface SlackNotificationStatus {
  state: SlackNotificationState;
  dmEnabled: boolean;
  /** The login email the automatic match is attempted against. */
  accountEmail: string;
  /** Address we deliver to: the verified one when linked, else the matched one. */
  slackEmail: string | null;
  slackUserName: string | null;
  /** For the `unavailable` and `unmatched` copy. */
  teamNames: string[];
}

/** How long a verification code posted into Slack stays usable. */
const SLACK_VERIFY_TTL_MS = 10 * 60 * 1000;

/** Wrong guesses allowed before the pending code is burned. */
const SLACK_VERIFY_MAX_ATTEMPTS = 5;

/**
 * Minimum gap between two code requests by the same person. The code is DMed
 * to whatever address they type, so without this the endpoint is a way to
 * repeatedly ping a colleague in Slack.
 */
const SLACK_VERIFY_RESEND_COOLDOWN_MS = 60 * 1000;

@Injectable()
export class SlackService {
  private readonly logger = new Logger(SlackService.name);
  private readonly activeTimers = new Map<
    string,
    {
      warningTimer: NodeJS.Timeout;
      expiryTimer: NodeJS.Timeout;
      channelId: string;
      teamId: string;
    }
  >();

  /**
   * Codes waiting to be pasted back, keyed `projectId:userId`.
   *
   * In memory on purpose, mirroring `activeTimers` above: these live ten
   * minutes and losing them on a restart costs the user one click to resend.
   * Persisting a short-lived secret buys nothing and adds a row to clean up.
   */
  private readonly pendingSlackVerifications = new Map<
    string,
    {
      code: string;
      email: string;
      slackUserId: string;
      slackUserName: string;
      slackWorkspaceId: string;
      sentAt: number;
      expiresAt: number;
      attempts: number;
    }
  >();

  constructor(
    private readonly configService: ConfigService,
    private readonly aiService: AiService,
    @InjectRepository(SlackWorkspace)
    private readonly slackWorkspaceRepo: Repository<SlackWorkspace>,
    @InjectRepository(ChatSession)
    private readonly sessionRepo: Repository<ChatSession>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(SlackNotificationPreference)
    private readonly notificationPreferenceRepo: Repository<SlackNotificationPreference>,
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

      // Top-level @mention (no thread_ts): find the active session for this channel
      if (!event.thread_ts) {
        const activeSession = await this.sessionRepo.findOne({
          where: {
            projectId: project.id,
            slackChannelId: event.channel,
            source: 'slack',
            slackThreadTs: IsNull(),
            slackSessionEnded: false,
          },
          order: { updatedAt: 'DESC' },
        });

        if (activeSession) {
          // Re-fetch to avoid race conditions (session may have been ended between our query and now)
          const latest = await this.sessionRepo.findOne({
            where: { id: activeSession.id },
          });

          const shouldContinue =
            latest &&
            !latest.slackSessionEnded &&
            latest.slackSessionExpiresAt &&
            new Date() <= latest.slackSessionExpiresAt;

          if (!shouldContinue) {
            // Session is already ended, expired, or has no expiry set — end it and start fresh
            if (latest && !latest.slackSessionEnded) {
              latest.slackSessionEnded = true;
              latest.slackSessionExpiresAt = null;
              await this.sessionRepo.save(latest);
              this.clearTimers(latest.id);
            }

            await slackClient.chat.postMessage({
              channel: event.channel,
              text: '_Previous conversation has ended. Starting a new one._',
            });
          } else {
            // Active session exists — continue it, clear timers
            session = latest;
            session.slackSessionExpiresAt = null;
            await this.sessionRepo.save(session);
            this.clearTimers(session.id);
          }
        }
      }

      if (!session) {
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
    }

    // Show thinking indicator below the message input box
    const indicatorThreadTs = event.thread_ts || event.ts;
    try {
      await slackClient.assistant.threads.setStatus({
        channel_id: event.channel,
        thread_ts: indicatorThreadTs,
        status: 'is thinking…',
      });
    } catch (err) {
      this.logger.warn(
        `Failed to set thinking status: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    // Stream AI response
    let fullResponse = '';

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
        }
      }
    } catch (err) {
      this.logger.error(
        `AI stream failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      fullResponse =
        'Sorry, I encountered an error while processing your request. Please try again.';
    }

    // Post final response directly to the channel (not as a thread reply)
    if (fullResponse) {
      await slackClient.chat.postMessage({
        channel: event.channel,
        thread_ts: event.thread_ts,
        text: fullResponse,
      });
    }

    // Clear the thinking indicator
    try {
      await slackClient.assistant.threads.setStatus({
        channel_id: event.channel,
        thread_ts: indicatorThreadTs,
        status: '',
      });
    } catch {
      // Indicator will auto-clear after 2 minutes anyway
    }

    // Schedule warning + expiry timers for top-level sessions
    if (!event.thread_ts) {
      this.scheduleTimers(session.id, event.channel, teamId);
    }
  }

  private scheduleTimers(
    sessionId: string,
    channelId: string,
    teamId: string,
  ): void {
    this.clearTimers(sessionId);

    const warningTimer = setTimeout(() => {
      void this.postWarningMessage(sessionId, channelId, teamId);
    }, SLACK_SESSION_WARNING_AT_MS);

    const expiryTimer = setTimeout(() => {
      void this.handleSessionExpiry(sessionId, channelId, teamId);
    }, SLACK_SESSION_TIMEOUT_MS);

    this.activeTimers.set(sessionId, {
      warningTimer,
      expiryTimer,
      channelId,
      teamId,
    });

    // Also persist the expiry time for recovery after server restart
    void this.sessionRepo.update(sessionId, {
      slackSessionExpiresAt: new Date(Date.now() + SLACK_SESSION_TIMEOUT_MS),
    });
  }

  private clearTimers(sessionId: string): void {
    const timers = this.activeTimers.get(sessionId);
    if (timers) {
      clearTimeout(timers.warningTimer);
      clearTimeout(timers.expiryTimer);
      this.activeTimers.delete(sessionId);
    }
  }

  private async postWarningMessage(
    sessionId: string,
    channelId: string,
    teamId: string,
  ): Promise<void> {
    const session = await this.sessionRepo.findOne({
      where: { id: sessionId },
    });
    if (!session || session.slackSessionEnded) return;

    const workspace = await this.slackWorkspaceRepo.findOne({
      where: { teamId, isActive: true },
    });
    if (!workspace) return;

    try {
      const botToken = this.decryptToken(workspace.accessTokenEncrypted);
      const slackClient = new WebClient(botToken);
      await slackClient.chat.postMessage({
        channel: channelId,
        text: `_${WARNING_MESSAGE}_`,
      });
    } catch (err) {
      this.logger.error(
        `Failed to post warning message: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async handleSessionExpiry(
    sessionId: string,
    channelId: string,
    teamId: string,
  ): Promise<void> {
    const session = await this.sessionRepo.findOne({
      where: { id: sessionId },
    });
    if (!session || session.slackSessionEnded) return;

    await this.endSlackSession(sessionId);

    const workspace = await this.slackWorkspaceRepo.findOne({
      where: { teamId, isActive: true },
    });
    if (!workspace) return;

    try {
      const botToken = this.decryptToken(workspace.accessTokenEncrypted);
      const slackClient = new WebClient(botToken);
      await slackClient.chat.postMessage({
        channel: channelId,
        text: '_The AI conversation has ended due to inactivity. The next @mention will start a new conversation._',
      });
    } catch (err) {
      this.logger.error(
        `Failed to post expiry message: ${err instanceof Error ? err.message : String(err)}`,
      );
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
      // Needed by users.lookupByEmail, which is how a person's login email is
      // matched to their Slack account. Plain `users:read` returns profiles
      // with the email field absent, so a workspace connected before this was
      // added answers every lookup with `missing_scope` until someone runs
      // "Add to Slack" again.
      'users:read.email',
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

  /**
   * The connected workspaces, minus the bot token.
   *
   * `select` is not cosmetic: a bare `find()` serialises the whole entity, and
   * `accessTokenEncrypted` would then be handed to every caller who can read
   * this project's Slack settings. The column is the one field on the row that
   * must never leave the server.
   */
  async getWorkspaces(projectId: string): Promise<SlackWorkspaceSummary[]> {
    return this.slackWorkspaceRepo.find({
      where: { projectId },
      order: { createdAt: 'DESC' },
      select: {
        id: true,
        projectId: true,
        teamId: true,
        teamName: true,
        botUserId: true,
        scopes: true,
        isActive: true,
        createdAt: true,
      },
    });
  }

  /**
   * DMs one Slack user from a workspace's bot.
   *
   * `chat.postMessage` with a user id in `channel` is the path that works on
   * `chat:write` alone. If a workspace's token insists on a real IM channel we
   * fall back to `conversations.open`, which costs an `im:write` scope the
   * current tokens do not have — so that branch surfaces its own Slack error
   * rather than pretending to have delivered.
   */
  private async postDirectMessage(
    client: WebClient,
    slackUserId: string,
    text: string,
  ): Promise<void> {
    try {
      await client.chat.postMessage({ channel: slackUserId, text });
      return;
    } catch (err) {
      const first = this.slackErrorCode(err);
      if (first !== 'channel_not_found') throw err;

      const opened = await client.conversations.open({ users: slackUserId });
      await client.chat.postMessage({
        channel: opened.channel!.id!,
        text,
      });
    }
  }

  /** Slack's WebClient hides the useful string in `err.data.error`. */
  private slackErrorCode(err: unknown): string {
    const data = (err as { data?: { error?: string } })?.data;
    if (data?.error) return data.error;
    return err instanceof Error ? err.message : String(err);
  }

  // ---------------------------------------------------------------- notifications

  /**
   * Finds the Slack account for `email` across the project's active workspaces.
   *
   * Three outcomes, not two. `missing_scope` means the workspace was connected
   * before `users:read.email` was requested and no lookup is possible at all —
   * reporting that as "not found" would tell the person to link an account when
   * the real fix is for a Super Admin to reconnect the workspace.
   */
  private async lookupByEmail(
    workspaces: SlackWorkspace[],
    email: string,
  ): Promise<
    | { outcome: 'found'; slackUserId: string; name: string; workspace: SlackWorkspace }
    | { outcome: 'not_found' }
    | { outcome: 'unavailable' }
  > {
    let anyWorkspaceCouldCheck = false;

    for (const workspace of workspaces) {
      const client = new WebClient(
        this.decryptToken(workspace.accessTokenEncrypted),
      );
      try {
        const res = await client.users.lookupByEmail({ email });
        anyWorkspaceCouldCheck = true;
        if (res.user?.id) {
          return {
            outcome: 'found',
            slackUserId: res.user.id,
            name:
              res.user.profile?.real_name ?? res.user.name ?? res.user.id,
            workspace,
          };
        }
      } catch (err) {
        const code = this.slackErrorCode(err);
        if (code === 'users_not_found') {
          // A definite answer from this workspace; keep trying the others.
          anyWorkspaceCouldCheck = true;
          continue;
        }
        this.logger.debug(
          `lookupByEmail on ${workspace.teamName} failed: ${code}`,
        );
      }
    }

    return anyWorkspaceCouldCheck
      ? { outcome: 'not_found' }
      : { outcome: 'unavailable' };
  }

  private activeWorkspaces(projectId: string): Promise<SlackWorkspace[]> {
    return this.slackWorkspaceRepo.find({
      where: { projectId, isActive: true },
      order: { createdAt: 'DESC' },
    });
  }

  async getNotificationStatus(
    projectId: string,
    userId: string,
    accountEmail: string,
  ): Promise<SlackNotificationStatus> {
    const workspaces = await this.activeWorkspaces(projectId);
    const preference = await this.notificationPreferenceRepo.findOne({
      where: { projectId, userId },
    });
    const dmEnabled = preference?.dmEnabled ?? true;
    const teamNames = workspaces.map((w) => w.teamName);

    if (workspaces.length === 0) {
      return {
        state: 'no_workspace',
        dmEnabled,
        accountEmail,
        slackEmail: null,
        slackUserName: null,
        teamNames,
      };
    }

    // A verified link wins over the email match, and costs no API call.
    if (preference?.slackUserId) {
      return {
        state: 'linked',
        dmEnabled,
        accountEmail,
        slackEmail: preference.verifiedEmail,
        slackUserName: preference.slackUserName,
        teamNames,
      };
    }

    const match = await this.lookupByEmail(workspaces, accountEmail);
    if (match.outcome === 'found') {
      return {
        state: 'matched',
        dmEnabled,
        accountEmail,
        slackEmail: accountEmail,
        slackUserName: match.name,
        teamNames,
      };
    }

    return {
      state: match.outcome === 'unavailable' ? 'unavailable' : 'unmatched',
      dmEnabled,
      accountEmail,
      slackEmail: null,
      slackUserName: null,
      teamNames,
    };
  }

  async setDmEnabled(
    projectId: string,
    userId: string,
    dmEnabled: boolean,
  ): Promise<void> {
    const existing = await this.notificationPreferenceRepo.findOne({
      where: { projectId, userId },
    });
    if (existing) {
      existing.dmEnabled = dmEnabled;
      await this.notificationPreferenceRepo.save(existing);
      return;
    }
    await this.notificationPreferenceRepo.save(
      this.notificationPreferenceRepo.create({ projectId, userId, dmEnabled }),
    );
  }

  /**
   * Looks up `email` in Slack and, on a hit, DMs a code to that account.
   *
   * The code is the proof of control: it is only ever readable inside the Slack
   * account being claimed, so someone typing a colleague's address learns
   * nothing and links nothing. The cooldown is what stops the endpoint from
   * being used to ping that colleague repeatedly.
   */
  async startEmailVerification(
    projectId: string,
    userId: string,
    email: string,
  ): Promise<{ slackUserName: string; teamName: string }> {
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      throw new BadRequestException('That does not look like an email address.');
    }

    const pendingKey = `${projectId}:${userId}`;
    const pending = this.pendingSlackVerifications.get(pendingKey);
    if (
      pending &&
      Date.now() - pending.sentAt < SLACK_VERIFY_RESEND_COOLDOWN_MS
    ) {
      const wait = Math.ceil(
        (SLACK_VERIFY_RESEND_COOLDOWN_MS - (Date.now() - pending.sentAt)) / 1000,
      );
      throw new BadRequestException(
        `A code was just sent. Try again in ${wait} seconds.`,
      );
    }

    const workspaces = await this.activeWorkspaces(projectId);
    if (workspaces.length === 0) {
      throw new BadRequestException(
        'No Slack workspace is connected to this project.',
      );
    }

    const match = await this.lookupByEmail(workspaces, normalized);
    if (match.outcome === 'unavailable') {
      throw new BadRequestException(
        'This workspace needs to be reconnected before email addresses can be checked. Ask a Super Admin to click "Add to Slack" again.',
      );
    }
    if (match.outcome === 'not_found') {
      throw new NotFoundException(
        'No Slack account in this workspace uses that email address.',
      );
    }

    const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
    const client = new WebClient(
      this.decryptToken(match.workspace.accessTokenEncrypted),
    );

    try {
      await this.postDirectMessage(
        client,
        match.slackUserId,
        `Your verification code is *${code}*.\n` +
          'Paste it back into the Slack Notification settings to start getting notified here. ' +
          'It expires in 10 minutes. If you did not ask for this, ignore this message.',
      );
    } catch (err) {
      const errorCode = this.slackErrorCode(err);
      this.logger.warn(`Verification DM failed: ${errorCode}`);
      throw new BadRequestException(
        `Slack refused to deliver the code (${errorCode}).`,
      );
    }

    this.pendingSlackVerifications.set(pendingKey, {
      code,
      email: normalized,
      slackUserId: match.slackUserId,
      slackUserName: match.name,
      slackWorkspaceId: match.workspace.id,
      sentAt: Date.now(),
      expiresAt: Date.now() + SLACK_VERIFY_TTL_MS,
      attempts: 0,
    });

    return { slackUserName: match.name, teamName: match.workspace.teamName };
  }

  async confirmEmailVerification(
    projectId: string,
    userId: string,
    code: string,
  ): Promise<{ slackUserName: string; verifiedEmail: string }> {
    const pendingKey = `${projectId}:${userId}`;
    const pending = this.pendingSlackVerifications.get(pendingKey);

    if (!pending || pending.expiresAt < Date.now()) {
      this.pendingSlackVerifications.delete(pendingKey);
      throw new BadRequestException(
        'That code has expired. Request a new one.',
      );
    }

    if (pending.code !== code.trim()) {
      pending.attempts += 1;
      // Burning the code on repeated wrong guesses is what keeps six digits
      // from being brute-forceable.
      if (pending.attempts >= SLACK_VERIFY_MAX_ATTEMPTS) {
        this.pendingSlackVerifications.delete(pendingKey);
        throw new BadRequestException(
          'Too many wrong codes. Request a new one.',
        );
      }
      throw new BadRequestException('That code is not right.');
    }

    const existing = await this.notificationPreferenceRepo.findOne({
      where: { projectId, userId },
    });
    const row =
      existing ??
      this.notificationPreferenceRepo.create({
        projectId,
        userId,
        dmEnabled: true,
      });

    row.slackUserId = pending.slackUserId;
    row.slackWorkspaceId = pending.slackWorkspaceId;
    row.verifiedEmail = pending.email;
    row.slackUserName = pending.slackUserName;
    await this.notificationPreferenceRepo.save(row);

    this.pendingSlackVerifications.delete(pendingKey);
    return {
      slackUserName: pending.slackUserName,
      verifiedEmail: pending.email,
    };
  }

  async unlinkSlackAccount(projectId: string, userId: string): Promise<void> {
    this.pendingSlackVerifications.delete(`${projectId}:${userId}`);
    const existing = await this.notificationPreferenceRepo.findOne({
      where: { projectId, userId },
    });
    if (!existing) return;

    existing.slackUserId = null;
    existing.slackWorkspaceId = null;
    existing.verifiedEmail = null;
    existing.slackUserName = null;
    await this.notificationPreferenceRepo.save(existing);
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

  async handleSlashCommand(
    payload: SlackSlashCommandPayload,
  ): Promise<{ text: string }> {
    if (payload.command !== '/aijoe') {
      return { text: `Unknown command \`${payload.command}\`.` };
    }

    const subcommand = payload.text.trim().toLowerCase();

    if (subcommand !== 'endconversation') {
      return {
        text:
          `Unknown command: \`/aijoe ${payload.text}\`.\n` +
          'Available subcommand: `endconversation` — ends the current AI conversation in this channel.',
      };
    }

    const workspace = await this.slackWorkspaceRepo.findOne({
      where: { teamId: payload.team_id, isActive: true },
    });

    if (!workspace) {
      return {
        text: 'No active Slack workspace connected. Please connect a workspace first.',
      };
    }

    // Find the active session for this channel
    const activeSession = await this.sessionRepo.findOne({
      where: {
        projectId: workspace.projectId,
        slackChannelId: payload.channel_id,
        source: 'slack',
        slackThreadTs: IsNull(),
        slackSessionEnded: false,
      },
      order: { updatedAt: 'DESC' },
    });

    if (!activeSession) {
      return {
        text: 'There is no active AI conversation in this channel to end.',
      };
    }

    await this.endSlackSession(activeSession.id);

    return {
      text: 'The AI conversation has been ended. The next `@mention` will start a new conversation.',
    };
  }

  async endSlackSession(sessionId: string): Promise<void> {
    this.clearTimers(sessionId);
    await this.sessionRepo.update(sessionId, {
      slackSessionEnded: true,
      slackSessionExpiresAt: null,
    });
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
