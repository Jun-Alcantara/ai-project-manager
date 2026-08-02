import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { KanbanBoard } from './kanban-board.entity';
import { KanbanColumn } from './kanban-column.entity';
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
