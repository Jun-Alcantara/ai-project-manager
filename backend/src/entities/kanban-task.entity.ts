import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { KanbanBoard } from './kanban-board.entity';
import { KanbanColumn } from './kanban-column.entity';
import { KanbanEpic } from './kanban-epic.entity';
import { User } from './user.entity';

@Entity('kanban_tasks')
export class KanbanTask {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  boardId: string;

  @ManyToOne(() => KanbanBoard, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'boardId' })
  board: KanbanBoard;

  @Column()
  columnId: string;

  @ManyToOne(() => KanbanColumn, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'columnId' })
  column: KanbanColumn;

  @Column({ type: 'uuid', nullable: true })
  parentTaskId: string | null;

  @ManyToOne(() => KanbanTask, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'parentTaskId' })
  parentTask: KanbanTask | null;

  /**
   * The task that has to land before this one can start. Any task in the same
   * project, on any board — a dependency does not respect board boundaries.
   * Cleared rather than cascaded when the blocker is deleted: losing the
   * blocker unblocks this task, it does not delete it.
   */
  @Column({ type: 'uuid', nullable: true })
  blockedByTaskId: string | null;

  @ManyToOne(() => KanbanTask, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'blockedByTaskId' })
  blockedBy: KanbanTask | null;

  /**
   * The larger body of work this task belongs to, or null when it stands on its
   * own. Any epic in the same project — an epic gathers work across boards.
   * Cleared rather than cascaded when the epic is deleted: losing the epic
   * ungroups the task, it does not delete the work.
   *
   * Independent of `parentTaskId`. A task can sit in an epic and still have
   * subtasks, and a subtask can be filed into an epic directly. If a move
   * between boards is ever added, one that crosses into another project has to
   * clear this — the same rule `blockedByTaskId` would need.
   */
  @Index('IDX_kanban_tasks_epicId')
  @Column({ type: 'uuid', nullable: true })
  epicId: string | null;

  @ManyToOne(() => KanbanEpic, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'epicId' })
  epic: KanbanEpic | null;

  /**
   * Project member the task is assigned to. Cleared rather than cascaded when
   * the user is deleted, so the task itself survives losing its assignee.
   */
  @Column({ type: 'uuid', nullable: true })
  assigneeUserId: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'assigneeUserId' })
  assignee: User | null;

  /**
   * Deadline as a calendar day (no time, no zone) — a task due "July 31" is
   * due on that date wherever the viewer happens to be.
   */
  @Column({ type: 'date', nullable: true })
  dueDate: string | null;

  /**
   * Human-readable identifier, unique within the project: APRAS-001. Assigned
   * once at creation and never reused, so it can be quoted in a branch name, a
   * commit message, or a conversation without pasting a uuid. Nullable only
   * for tasks that predate references and have yet to be backfilled.
   */
  @Index()
  @Column({ type: 'varchar', nullable: true })
  reference: string | null;

  /**
   * Git branch the work for this task lives on. Set by whoever starts the
   * work — the `/implement` command writes it when it cuts the branch.
   */
  @Column({ type: 'varchar', nullable: true })
  branch: string | null;

  @Column()
  title: string;

  /**
   * Markdown rendering of the description. Lossy — images survive, video/audio
   * /file blocks do not — but it is what the AI and MCP tools read and write,
   * so it is kept in sync with descriptionJson on every editor save.
   */
  @Column({ type: 'text', nullable: true })
  description: string | null;

  /**
   * The editor's own block document, and the source of truth when present.
   * Null for tasks last written by a tool that only speaks markdown, in which
   * case the editor falls back to parsing `description`.
   */
  @Column({ type: 'jsonb', nullable: true })
  descriptionJson: unknown[] | null;

  /**
   * The implementer-facing half of the ticket, kept out of `description` so the
   * requirements stay readable to a stakeholder. Same two-representation deal
   * as the description: markdown for the tools, block document for the editor.
   */
  @Column({ type: 'text', nullable: true })
  technicalNotes: string | null;

  @Column({ type: 'jsonb', nullable: true })
  technicalNotesJson: unknown[] | null;

  @Column({ type: 'double precision' })
  position: number;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
