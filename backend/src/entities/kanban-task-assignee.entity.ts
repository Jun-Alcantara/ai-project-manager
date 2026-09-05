import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
  Index,
} from 'typeorm';
import { KanbanTask } from './kanban-task.entity';
import { User } from './user.entity';

/**
 * One person assigned to one task. Replaces the single `assigneeUserId` column
 * that used to live on `kanban_tasks`.
 *
 * A row *is* the assignment, so both sides cascade on delete: removing the task
 * or the user removes the assignment. That reads differently from the column it
 * replaced, which was `SET NULL` — but the outcome is the same one the board
 * wants. The task survives, holding one fewer assignee instead of holding a
 * null.
 */
@Entity('kanban_task_assignees')
@Unique('UQ_kanban_task_assignee', ['taskId', 'userId'])
export class KanbanTaskAssignee {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  taskId: string;

  @ManyToOne(() => KanbanTask, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'taskId' })
  task: KanbanTask;

  @Index()
  @Column()
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  /**
   * When the assignment was made. Not what orders the avatars on a card —
   * `setAssignees` writes a whole list in one statement, so every row of one
   * save shares a single `now()`. KanbanService sorts by name instead.
   */
  @CreateDateColumn()
  createdAt: Date;
}
