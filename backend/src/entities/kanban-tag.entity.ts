import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
  Index,
} from 'typeorm';
import { KanbanBoard } from './kanban-board.entity';

/**
 * A label a board defines for itself, free for its cards to wear.
 *
 * Scoped to the board rather than the project: boards in one project are run
 * by different people for different work, and a shared vocabulary imposed
 * across all of them would be nobody's. The cost is that two boards wanting
 * "Bug" each define it, which is the right trade — defining a tag is one
 * dialog, and agreeing on a project-wide list is a meeting.
 */
@Entity('kanban_tags')
@Unique('UQ_kanban_tag_name', ['boardId', 'name'])
export class KanbanTag {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  boardId: string;

  @ManyToOne(() => KanbanBoard, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'boardId' })
  board: KanbanBoard;

  @Column()
  name: string;

  /**
   * Background of the chip, as `#rrggbb`. Stored rather than picked from a
   * fixed palette by index: the set of offered swatches will move, and a tag
   * should not change colour because the palette did.
   *
   * The text drawn on top is computed from this at render time, so any colour
   * stays readable without a second column to keep in step.
   */
  @Column({ type: 'varchar', length: 7 })
  color: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
