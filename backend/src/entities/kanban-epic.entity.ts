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
import { Project } from './project.entity';

/**
 * The palette an epic's colour is picked from. A closed set rather than a free
 * string for three reasons: Tailwind cannot generate a class from a value it
 * only sees at runtime, so the frontend maps each key to a literal class pair
 * and owns the light/dark contrast; an agent given an enum cannot invent
 * `#ff0000`; and every other categorical column in this schema is a varchar
 * with a union beside it (see `KanbanTaskCommentKind`, `NotificationType`).
 */
export const EPIC_COLORS = [
  'slate',
  'violet',
  'blue',
  'cyan',
  'green',
  'amber',
  'orange',
  'pink',
] as const;

export type EpicColor = (typeof EPIC_COLORS)[number];

export function isEpicColor(value: string): value is EpicColor {
  return (EPIC_COLORS as readonly string[]).includes(value);
}

/**
 * A body of work that spans more tickets than one card can hold — "the billing
 * rewrite", "onboarding v2".
 *
 * An epic is a container, not a card: it never sits in a column and never moves
 * through a workflow. It belongs to the project rather than a board, because
 * the work it gathers routinely crosses boards, exactly as a blocker does.
 * It is also independent of `parentTaskId`: a task can be in an epic and still
 * have subtasks, and a subtask can be filed into an epic of its own.
 */
@Entity('kanban_epics')
export class KanbanEpic {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Named to match the migration exactly. Development creates this through
  // synchronize and production through the migration; if the two disagreed on
  // a name, a database would end up carrying both copies of the same index.
  @Index('IDX_kanban_epics_projectId')
  @Column()
  projectId: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'projectId' })
  project: Project;

  /**
   * Unique within the project, case-insensitively — enforced in the service
   * rather than by a constraint, because the name is how an agent addresses an
   * epic ("file this under Billing") and a lower(name) index is not something
   * TypeORM's synchronize can reproduce for a developer's database.
   */
  @Column()
  name: string;

  @Column({ type: 'varchar', default: 'slate' })
  color: EpicColor;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
