import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WebClient } from '@slack/web-api';
import * as crypto from 'crypto';
import { SlackWorkspace } from '../entities/slack-workspace.entity';
import { SlackNotificationPreference } from '../entities/slack-notification-preference.entity';

const ALGORITHM = 'aes-256-gcm';

/** Where a DM should go, once we know a person is reachable at all. */
export interface SlackDeliveryTarget {
  slackUserId: string;
  workspace: SlackWorkspace;
}

export type SlackEmailLookup =
  | {
      outcome: 'found';
      slackUserId: string;
      name: string;
      workspace: SlackWorkspace;
    }
  | { outcome: 'not_found' }
  | { outcome: 'unavailable' };

/**
 * One DM about one card. Every kind of notice carries the same thing — who did
 * it, which card, and a single line of detail — so they share a payload and
 * differ only in the verb phrase, built in `taskText`.
 */
export interface TaskDmPayload {
  projectId: string;
  boardId: string;
  taskId: string;
  actorName: string;
  taskReference: string | null;
  taskTitle: string;
  /**
   * The detail line, rendered as a blockquote under the headline: a comment's
   * lead-in, a card's column, or `From → To`. The caller composes it, so the
   * DM and the inbox row it accompanies always read the same.
   */
  detail: string;
}

/**
 * Everything that needs a Slack bot token but must not depend on the rest of
 * the Slack feature.
 *
 * This module exists to break a cycle, and that is its whole reason for being:
 * `SlackModule` imports `AiModule` for the bot's chat, `AiModule` imports
 * `KanbanModule`, and `KanbanModule` imports `NotificationsModule`. Had
 * `NotificationsModule` imported `SlackModule` to get at a DM sender, Nest
 * would refuse to boot. Both modules import this leaf instead, and neither
 * imports the other.
 *
 * Keep it dependency-free. Adding `AiModule`, `AuthModule` or `KanbanModule`
 * here re-closes the cycle.
 */
@Injectable()
export class SlackNotifierService {
  private readonly logger = new Logger(SlackNotifierService.name);

  constructor(
    private readonly configService: ConfigService,
    @InjectRepository(SlackWorkspace)
    private readonly workspaceRepo: Repository<SlackWorkspace>,
    @InjectRepository(SlackNotificationPreference)
    private readonly preferenceRepo: Repository<SlackNotificationPreference>,
  ) {}

  activeWorkspaces(projectId: string): Promise<SlackWorkspace[]> {
    return this.workspaceRepo.find({
      where: { projectId, isActive: true },
      order: { createdAt: 'DESC' },
    });
  }

  clientFor(workspace: SlackWorkspace): WebClient {
    return new WebClient(this.decryptToken(workspace.accessTokenEncrypted));
  }

  /**
   * Finds the Slack account for `email` across the given workspaces.
   *
   * Three outcomes, not two. `missing_scope` means the workspace was connected
   * before `users:read.email` was requested and no lookup is possible at all —
   * reporting that as "not found" would tell the person to link an account
   * when the real fix is for a Super Admin to reconnect the workspace.
   */
  async lookupByEmail(
    workspaces: SlackWorkspace[],
    email: string,
  ): Promise<SlackEmailLookup> {
    let anyWorkspaceCouldCheck = false;

    for (const workspace of workspaces) {
      const client = this.clientFor(workspace);
      try {
        const res = await client.users.lookupByEmail({ email });
        anyWorkspaceCouldCheck = true;
        if (res.user?.id) {
          return {
            outcome: 'found',
            slackUserId: res.user.id,
            name: res.user.profile?.real_name ?? res.user.name ?? res.user.id,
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

  /**
   * DMs one Slack user from a workspace's bot.
   *
   * `chat.postMessage` with a user id in `channel` is the path that works on
   * `chat:write` alone. If a workspace's token insists on a real IM channel we
   * fall back to `conversations.open`, which costs an `im:write` scope the
   * current tokens do not have — so that branch surfaces its own Slack error
   * rather than pretending to have delivered.
   */
  async postDirectMessage(
    client: WebClient,
    slackUserId: string,
    text: string,
  ): Promise<void> {
    try {
      await client.chat.postMessage({ channel: slackUserId, text });
      return;
    } catch (err) {
      if (this.slackErrorCode(err) !== 'channel_not_found') throw err;

      const opened = await client.conversations.open({ users: slackUserId });
      await client.chat.postMessage({ channel: opened.channel!.id!, text });
    }
  }

  /**
   * Decides whether this person is reachable in Slack for this project, and where.
   *
   * Returns null — silently, by design — whenever they are not: no workspace,
   * the toggle off, no verified link and no email match. A mention must not
   * fail because someone never set Slack up.
   */
  async resolveDeliveryTarget(
    projectId: string,
    userId: string,
    accountEmail: string,
  ): Promise<SlackDeliveryTarget | null> {
    const preference = await this.preferenceRepo.findOne({
      where: { projectId, userId },
    });

    // Absent row means defaults, which are "on". Only an explicit false opts out.
    if (preference && !preference.dmEnabled) return null;

    const workspaces = await this.activeWorkspaces(projectId);
    if (workspaces.length === 0) return null;

    // A verified link wins over the email match, and costs no API call.
    if (preference?.slackUserId) {
      const workspace =
        workspaces.find((w) => w.id === preference.slackWorkspaceId) ?? null;
      if (!workspace) {
        // The workspace the link was made against has since been disconnected.
        this.logger.debug(
          `Verified Slack link for user ${userId} points at workspace ${preference.slackWorkspaceId}, which is no longer active`,
        );
        return null;
      }
      return { slackUserId: preference.slackUserId, workspace };
    }

    const match = await this.lookupByEmail(workspaces, accountEmail);
    if (match.outcome !== 'found') return null;
    return { slackUserId: match.slackUserId, workspace: match.workspace };
  }

  /**
   * Sends one "you were mentioned" DM. Never throws.
   *
   * Callers fire this without awaiting, off the back of a comment write, so a
   * Slack outage has to be a logged warning rather than a failed comment.
   */
  async sendMentionDm(
    userId: string,
    accountEmail: string,
    payload: TaskDmPayload,
  ): Promise<void> {
    await this.sendTaskDm(userId, accountEmail, payload, 'mentioned you in');
  }

  /** Sends one "somebody answered your comment" DM. Never throws. */
  async sendReplyDm(
    userId: string,
    accountEmail: string,
    payload: TaskDmPayload,
  ): Promise<void> {
    await this.sendTaskDm(userId, accountEmail, payload, 'replied to you in');
  }

  /** Sends one "you were given this card" DM. Never throws. */
  async sendAssignedDm(
    userId: string,
    accountEmail: string,
    payload: TaskDmPayload,
  ): Promise<void> {
    await this.sendTaskDm(userId, accountEmail, payload, 'assigned you');
  }

  /** Sends one "your card changed status" DM. Never throws. */
  async sendStatusChangeDm(
    userId: string,
    accountEmail: string,
    payload: TaskDmPayload,
  ): Promise<void> {
    await this.sendTaskDm(userId, accountEmail, payload, 'moved');
  }

  /**
   * The one delivery path behind all three. Never throws: every caller fires it
   * without awaiting, off the back of a board write, so a Slack outage has to
   * be a logged warning rather than a failed assignment or move.
   */
  private async sendTaskDm(
    userId: string,
    accountEmail: string,
    payload: TaskDmPayload,
    verb: string,
  ): Promise<void> {
    try {
      const target = await this.resolveDeliveryTarget(
        payload.projectId,
        userId,
        accountEmail,
      );
      if (!target) return;

      await this.postDirectMessage(
        this.clientFor(target.workspace),
        target.slackUserId,
        this.taskText(payload, verb),
      );
    } catch (err) {
      this.logger.warn(
        `Task DM to user ${userId} failed: ${this.slackErrorCode(err)}`,
      );
    }
  }

  /**
   * Slack mrkdwn, which is not markdown: links are `<url|label>`, and bold is
   * a single asterisk. `>` opens a blockquote for the detail line, and a
   * multi-line detail needs the marker repeated or the quote closes early.
   */
  private taskText(payload: TaskDmPayload, verb: string): string {
    return (
      `*${payload.actorName}* ${verb} ${this.taskLink(payload)}\n` +
      `>${payload.detail.replace(/\n/g, '\n>')}`
    );
  }

  /** A card as one mrkdwn link: `<deep link|UNITY-066 Some title>`. */
  private taskLink(payload: TaskDmPayload): string {
    const frontendUrl = this.configService
      .get<string>('FRONTEND_URL', 'http://localhost:3000')
      .replace(/\/+$/, '');
    const url = `${frontendUrl}/projects/${payload.projectId}/kanban/${payload.boardId}?taskId=${payload.taskId}`;
    const label = payload.taskReference
      ? `${payload.taskReference} ${payload.taskTitle}`
      : payload.taskTitle;

    return `<${url}|${this.escape(label)}>`;
  }

  /** The three characters Slack reads as markup inside a link label. */
  private escape(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /** Slack's WebClient hides the useful string in `err.data.error`. */
  slackErrorCode(err: unknown): string {
    const data = (err as { data?: { error?: string } })?.data;
    if (data?.error) return data.error;
    return err instanceof Error ? err.message : String(err);
  }

  /**
   * Duplicated from `SlackService` rather than shared, because sharing it would
   * mean importing that service and re-closing the cycle this module exists to
   * break. `slack-tools.ts` already holds a third copy.
   */
  decryptToken(encrypted: string): string {
    const key = Buffer.from(
      this.configService.get<string>(
        'ENCRYPTION_KEY',
        'default-key-32chars!!!',
      ),
      'utf8',
    );
    const data = Buffer.from(encrypted, 'base64');

    const decipher = crypto.createDecipheriv(
      ALGORITHM,
      key.slice(0, 32),
      data.subarray(0, 16),
    );
    decipher.setAuthTag(data.subarray(16, 32));

    return Buffer.concat([
      decipher.update(data.subarray(32)),
      decipher.final(),
    ]).toString('utf8');
  }
}
