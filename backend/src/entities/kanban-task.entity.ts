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
import { User } from './user.entity';

/** See `KanbanTask.draftStatus`. */
export type KanbanTaskDraftStatus = 'drafting' | 'failed';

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
   * Assignees live in `kanban_task_assignees`, not here. There is deliberately
   * no relation property for them: `updateTask` assigns the DTO onto this
   * entity and then saves it, and a relation array in that path would have
   * TypeORM writing join rows as a side effect of a title edit. KanbanService
   * loads and replaces them explicitly instead.
   */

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

  /**
   * What has to be demonstrably true before this ticket is done — the checklist
   * a reviewer signs off against. Its own field rather than a heading inside
   * `description` so it can be quoted, patched and searched on its own, and so
   * the requirements stay separate from the test for them. Same two
   * representations as the other bodies.
   */
  @Column({ type: 'text', nullable: true })
  acceptanceCriteria: string | null;

  @Column({ type: 'jsonb', nullable: true })
  acceptanceCriteriaJson: unknown[] | null;

  /**
   * Who filed the ticket. Set once, at creation, and never written again —
   * there is no DTO field for it, so no update path can reach it.
   *
   * Nullable for two reasons: every task predating this column has no answer
   * and inventing one would be a lie, and the foreign key releases rather than
   * cascades, so a card outlives the account that filed it.
   *
   * `createForeignKeyConstraints: false` matches `kanban_task_comments.userId`
   * — the relation is for loading, and the constraint is declared in the
   * migration where its ON DELETE behaviour is written out.
   */
  @Column({ type: 'uuid', nullable: true })
  createdByUserId: string | null;

  @ManyToOne(() => User, {
    onDelete: 'SET NULL',
    nullable: true,
    createForeignKeyConstraints: false,
  })
  @JoinColumn({ name: 'createdByUserId' })
  createdByUser: User | null;

  /**
   * The name of the MCP token the task was filed through, when an agent filed
   * it rather than a person in the web app. Denormalized for the same reason
   * as the one on a comment: the attribution has to survive the token being
   * revoked and deleted.
   *
   * Set alongside `createdByUserId`, not instead of it — the token belongs to
   * somebody, and both halves of "Claude, on Jun's behalf" are worth keeping.
   */
  @Column({ type: 'varchar', nullable: true })
  createdByAgentName: string | null;

  /**
   * Where an AI draft of this card has got to.
   *
   * `drafting` means the card exists but the agent is still writing it — the
   * board shows the run in place of the title rather than a card titled with
   * the raw note. `failed` means the run did not finish, and the card is left
   * as the ordinary one it already was: the note is still its title, so
   * nothing the person typed is lost. Null is every card that is not waiting
   * on a draft, which is almost all of them.
   *
   * A run lives in this process, so nothing can still be drafting after a
   * restart — `KanbanService.onModuleInit` clears any row left behind by one.
   */
  @Column({ type: 'varchar', nullable: true })
  draftStatus: KanbanTaskDraftStatus | null;

  /** Why the run failed, shown on the card. Null unless `draftStatus` is `failed`. */
  @Column({ type: 'text', nullable: true })
  draftError: string | null;

  @Column({ type: 'double precision' })
  position: number;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
