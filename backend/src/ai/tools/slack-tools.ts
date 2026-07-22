import { Repository } from 'typeorm';
import { WebClient } from '@slack/web-api';
import type { AITool, ToolExecutionContext } from './tool.interface';
import type { ChatSession } from '../../entities/chat-session.entity';
import type { SlackWorkspace } from '../../entities/slack-workspace.entity';
import * as crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';

export function createSlackFetchHistoryTool(
  sessionRepo: Repository<ChatSession>,
  slackWorkspaceRepo: Repository<SlackWorkspace>,
  encryptionKey: string,
): AITool {
  return {
    name: 'slack_fetch_history',
    description: `Fetch recent messages from the Slack channel or thread this conversation is in. Use this when you need to understand what was discussed before the current question, or to get context about the ongoing conversation.

Returns messages in chronological order with author names and timestamps.
Default limit is 10 messages, max is 50.`,

    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description:
            'Number of recent messages to fetch (default 10, max 50)',
          minimum: 1,
          maximum: 50,
        },
      },
    },

    async execute(
      input: Record<string, unknown>,
      context: ToolExecutionContext,
    ): Promise<string> {
      const limit = Math.min(Math.max(1, (input.limit as number) ?? 10), 50);

      if (!context.projectId) {
        return 'Error: Missing project context.';
      }

      // Find the current Slack session (most recently updated)
      const session = await sessionRepo.findOne({
        where: {
          projectId: context.projectId,
          source: 'slack',
        },
        order: { updatedAt: 'DESC' },
      });

      if (!session) {
        return 'Error: No active Slack conversation for this project.';
      }

      if (!session.slackChannelId) {
        return 'Error: No Slack channel associated with this conversation.';
      }

      // Find the Slack workspace for this project
      const workspace = await slackWorkspaceRepo.findOne({
        where: { projectId: context.projectId, isActive: true },
      });

      if (!workspace) {
        return 'Error: No active Slack workspace connected to this project.';
      }

      const botToken = decryptToken(
        workspace.accessTokenEncrypted,
        encryptionKey,
      );
      const slackClient = new WebClient(botToken);

      try {
        let messages;

        if (session.slackThreadTs) {
          const result = await slackClient.conversations.replies({
            channel: session.slackChannelId,
            ts: session.slackThreadTs,
            limit,
          });
          messages = result.messages ?? [];
        } else {
          const result = await slackClient.conversations.history({
            channel: session.slackChannelId,
            limit,
          });
          messages = result.messages ?? [];
        }

        if (messages.length === 0) {
          return 'No messages found in the conversation history.';
        }

        // Resolve user names
        const userNames = new Map<string, string>();
        for (const msg of messages) {
          if (msg.user && !userNames.has(msg.user)) {
            try {
              const info = await slackClient.users.info({ user: msg.user });
              userNames.set(
                msg.user,
                info.user?.real_name ?? info.user?.name ?? msg.user,
              );
            } catch {
              userNames.set(msg.user, msg.user);
            }
          }
        }

        // Format messages
        const lines = messages
          .filter((m) => m.text && !m.subtype)
          .map((m) => {
            const name = userNames.get(m.user) ?? 'unknown';
            const ts = m.ts
              ? new Date(parseFloat(m.ts) * 1000).toLocaleString()
              : 'unknown time';
            return `[${ts}] ${name}: ${m.text}`;
          });

        return `Recent Slack conversation history (${lines.length} messages):\n\n${lines.join('\n')}`;
      } catch (err) {
        return `Error fetching Slack history: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  };
}

function decryptToken(encrypted: string, encryptionKey: string): string {
  const key = Buffer.from(encryptionKey, 'utf8');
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
