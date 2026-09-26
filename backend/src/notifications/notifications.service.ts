import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import {
  Notification,
  type NotificationType,
} from '../entities/notification.entity';
import { ProjectMember } from '../entities/project-member.entity';
import { RealtimeService } from '../events/realtime.service';
import {
  SlackNotifierService,
  type TaskDmPayload,
} from '../slack/slack-notifier.service';
import type { NotificationView } from '../events/realtime.types';

/** How many notices the sidebar list asks for. Older ones stay readable by date. */
const LIST_LIMIT = 30;

/** Enough to name a card and link to it, which every kind of notice needs. */
interface TaskNotice {
  projectId: string;
  boardId: string;
  taskId: string;
  actorName: string;
  taskReference: string | null;
  taskTitle: string;
}

export interface MentionNotice extends TaskNotice {
  commentId: string;
  excerpt: string;
}

export interface AssignedNotice extends TaskNotice {
  /** The column the card sits in — the status the recipient is picking up. */
  columnName: string;
  /** `YYYY-MM-DD`, or null. Mentioned in the notice only when it is set. */
  dueDate: string | null;
}

export interface StatusChangeNotice extends TaskNotice {
  fromColumn: string;
  toColumn: string;
}

/** Exactly the columns `fanOut` writes, whatever kind of notice it is filing. */
interface NoticeRow extends TaskNotice {
  commentId: string | null;
  excerpt: string;
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/**
 * `2026-09-24` → `24 Sep`.
 *
 * Read in UTC because `dueDate` is a date-only column, deliberately carrying no
 * time and no zone — a card is due on that date wherever the reader happens to
 * be, and reading it in server-local time shifts it by one for half the world.
 *
 * Spelled out rather than handed to `toLocaleDateString`, so that the words
 * people receive are fixed here rather than by whichever ICU data the runtime
 * was built with: `en-GB` abbreviates this month as "Sept" on a current Node
 * and "Sep" on an older one, and a slim build with no full ICU quietly formats
 * as US English instead.
 */
function formatDueDate(dueDate: string): string {
  const date = new Date(`${dueDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return dueDate;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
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
    await this.fanOut(
      'comment_mention',
      userIds,
      actorUserId,
      {
        ...this.card(notice),
        commentId: notice.commentId,
        excerpt: notice.excerpt,
      },
      (userId, accountEmail) => {
        void this.slackNotifier.sendMentionDm(
          userId,
          accountEmail,
          this.dmPayload(notice, notice.excerpt),
        );
      },
    );
  }

  /**
   * Tells the author of a comment that somebody answered it.
   *
   * `commentId` is the *reply*, not the comment being answered. That is what
   * the inbox link needs: the client opens the thread the reply sits in, which
   * it works out from the reply's parent.
   */
  async notifyReply(
    userIds: string[],
    actorUserId: string | null,
    notice: MentionNotice,
  ): Promise<void> {
    await this.fanOut(
      'comment_reply',
      userIds,
      actorUserId,
      {
        ...this.card(notice),
        commentId: notice.commentId,
        excerpt: notice.excerpt,
      },
      (userId, accountEmail) => {
        void this.slackNotifier.sendReplyDm(
          userId,
          accountEmail,
          this.dmPayload(notice, notice.excerpt),
        );
      },
    );
  }

  /**
   * Files one notice per person newly put on a card.
   *
   * Callers pass only the people *added*, not the card's whole assignee list:
   * being reminded of a card you already had is noise, and the caller is the
   * only one that knows what the list looked like a moment ago.
   */
  async notifyAssigned(
    userIds: string[],
    actorUserId: string | null,
    notice: AssignedNotice,
  ): Promise<void> {
    const detail = notice.dueDate
      ? `${notice.columnName} · due ${formatDueDate(notice.dueDate)}`
      : notice.columnName;

    await this.fanOut(
      'task_assigned',
      userIds,
      actorUserId,
      { ...this.card(notice), commentId: null, excerpt: detail },
      (userId, accountEmail) => {
        void this.slackNotifier.sendAssignedDm(
          userId,
          accountEmail,
          this.dmPayload(notice, detail),
        );
      },
    );
  }

  /** Files one notice per assignee of a card that has changed column. */
  async notifyStatusChange(
    userIds: string[],
    actorUserId: string | null,
    notice: StatusChangeNotice,
  ): Promise<void> {
    const detail = `${notice.fromColumn} → ${notice.toColumn}`;

    await this.fanOut(
      'task_status_changed',
      userIds,
      actorUserId,
      { ...this.card(notice), commentId: null, excerpt: detail },
      (userId, accountEmail) => {
        void this.slackNotifier.sendStatusChangeDm(
          userId,
          accountEmail,
          this.dmPayload(notice, detail),
        );
      },
    );
  }

  /**
   * Saves a notice for each recipient, pushes it down their stream, then hands
   * each one to `sendDm`.
   *
   * Recipients are filtered against project membership rather than trusted
   * from the caller, and the actor is always dropped: nobody needs telling
   * about something they just did themselves.
   */
  private async fanOut(
    type: NotificationType,
    userIds: string[],
    actorUserId: string | null,
    row: NoticeRow,
    sendDm: (userId: string, accountEmail: string) => void,
  ): Promise<void> {
    const targets = userIds.filter((id) => id !== actorUserId);
    if (targets.length === 0) return;

    // `user` is loaded because the Slack fan-out below matches on the member's
    // login email, and doing it here costs no extra query per recipient.
    const members = await this.memberRepo.find({
      where: { projectId: row.projectId, userId: In(targets) },
      relations: { user: true },
    });
    if (members.length === 0) return;

    const saved = await this.notificationRepo.save(
      members.map((member) =>
        this.notificationRepo.create({
          ...row,
          type,
          userId: member.userId,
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
    // round trip — two when the recipient is resolved by email — and whoever
    // wrote the comment or moved the card must not wait on any of that, nor
    // have their write fail because Slack is down. The notifier's send methods
    // never throw; whether a given person is reachable and has DMs switched on
    // is decided in there.
    const emailByUserId = new Map(
      members.map((member) => [member.userId, member.user?.email]),
    );
    for (const notification of saved) {
      const email = emailByUserId.get(notification.userId);
      if (!email) continue;
      sendDm(notification.userId, email);
    }
  }

  /**
   * The card half of a notice, which is identical whatever it is about.
   *
   * Picked field by field rather than spread, because the notices carry extras
   * the row does not — a column name, a due date — and those must not ride
   * along into an entity that has no column for them.
   */
  private card(notice: TaskNotice): TaskNotice {
    return {
      projectId: notice.projectId,
      boardId: notice.boardId,
      taskId: notice.taskId,
      actorName: notice.actorName,
      taskReference: notice.taskReference,
      taskTitle: notice.taskTitle,
    };
  }

  /** The card half of a DM, plus the detail line it quotes underneath. */
  private dmPayload(notice: TaskNotice, detail: string): TaskDmPayload {
    return { ...this.card(notice), detail };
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
