import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Notification } from '../entities/notification.entity';
import { ProjectMember } from '../entities/project-member.entity';
import { RealtimeService } from '../events/realtime.service';
import { SlackNotifierService } from '../slack/slack-notifier.service';
import type { NotificationView } from '../events/realtime.types';

/** How many notices the sidebar list asks for. Older ones stay readable by date. */
const LIST_LIMIT = 30;

export interface MentionNotice {
  projectId: string;
  boardId: string;
  taskId: string;
  commentId: string;
  actorName: string;
  taskReference: string | null;
  taskTitle: string;
  excerpt: string;
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepo: Repository<Notification>,
    @InjectRepository(ProjectMember)
    private readonly memberRepo: Repository<ProjectMember>,
    private readonly realtime: RealtimeService,
    private readonly slackNotifier: SlackNotifierService,
  ) {}

  /**
   * Files one notice per mentioned person and pushes it down their stream.
   *
   * Filtered against project membership rather than trusted from the comment:
   * a mention link can be typed, pasted or copied from another project's
   * thread, and none of those should hand someone a notice about a card they
   * cannot open. The author is skipped — being told about your own comment is
   * noise.
   */
  async notifyMentions(
    userIds: string[],
    actorUserId: string | null,
    notice: MentionNotice,
  ): Promise<void> {
    const targets = userIds.filter((id) => id !== actorUserId);
    if (targets.length === 0) return;

    // `user` is loaded because the Slack fan-out below matches on the member's
    // login email, and doing it here costs no extra query per recipient.
    const members = await this.memberRepo.find({
      where: { projectId: notice.projectId, userId: In(targets) },
      relations: { user: true },
    });
    if (members.length === 0) return;

    const saved = await this.notificationRepo.save(
      members.map((member) =>
        this.notificationRepo.create({
          userId: member.userId,
          type: 'comment_mention',
          projectId: notice.projectId,
          boardId: notice.boardId,
          taskId: notice.taskId,
          commentId: notice.commentId,
          actorName: notice.actorName,
          taskReference: notice.taskReference,
          taskTitle: notice.taskTitle,
          excerpt: notice.excerpt,
          readAt: null,
        }),
      ),
    );

    for (const notification of saved) {
      this.realtime.publishToUser(notification.userId, {
        type: 'notification.created',
        notification: this.toView(notification),
      });
    }

    // Slack delivery is fire-and-forget. Each DM costs at least one Slack API
    // round trip — two when the recipient is resolved by email — and the person
    // posting the comment must not wait on any of that, nor have their comment
    // fail because Slack is down. `sendMentionDm` never throws; whether a given
    // person is reachable and has DMs switched on is decided in there.
    const emailByUserId = new Map(
      members.map((member) => [member.userId, member.user?.email]),
    );
    for (const notification of saved) {
      const email = emailByUserId.get(notification.userId);
      if (!email) continue;
      void this.slackNotifier.sendMentionDm(notification.userId, email, {
        projectId: notice.projectId,
        boardId: notice.boardId,
        taskId: notice.taskId,
        actorName: notice.actorName,
        taskReference: notice.taskReference,
        taskTitle: notice.taskTitle,
        excerpt: notice.excerpt,
      });
    }
  }

  async list(userId: string): Promise<NotificationView[]> {
    const notifications = await this.notificationRepo.find({
      where: { userId },
      order: { createdAt: 'DESC' },
      take: LIST_LIMIT,
    });
    return notifications.map((n) => this.toView(n));
  }

  countUnread(userId: string): Promise<number> {
    return this.notificationRepo.count({
      where: { userId, readAt: IsNull() },
    });
  }

  async markRead(userId: string, id: string): Promise<NotificationView> {
    const notification = await this.notificationRepo.findOne({
      where: { id, userId },
    });
    if (!notification) throw new NotFoundException('Notification not found');

    if (!notification.readAt) {
      notification.readAt = new Date();
      await this.notificationRepo.save(notification);
    }
    return this.toView(notification);
  }

  async markAllRead(userId: string): Promise<void> {
    await this.notificationRepo.update(
      { userId, readAt: IsNull() },
      { readAt: new Date() },
    );
  }

  /**
   * Detaches notices from a comment that has been removed. The notice itself
   * stays — "you were mentioned" remains true — but it stops claiming to link
   * to something that is no longer in the thread.
   */
  async detachComment(commentId: string): Promise<void> {
    await this.notificationRepo.update({ commentId }, { commentId: null });
  }

  private toView(notification: Notification): NotificationView {
    return {
      id: notification.id,
      type: notification.type,
      projectId: notification.projectId,
      boardId: notification.boardId,
      taskId: notification.taskId,
      commentId: notification.commentId,
      actorName: notification.actorName,
      taskReference: notification.taskReference,
      taskTitle: notification.taskTitle,
      excerpt: notification.excerpt,
      readAt: notification.readAt ? notification.readAt.toISOString() : null,
      createdAt: notification.createdAt.toISOString(),
    };
  }
}
