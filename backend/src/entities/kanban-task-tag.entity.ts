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
import { KanbanTag } from './kanban-tag.entity';

/**
 * One tag worn by one task. Modelled exactly like `kanban_task_assignees`, and
 * for the same reasons: the row *is* the labelling, so both sides cascade —
 * deleting the tag unlabels every card that wore it, which is what "delete this
 * tag" means to the person doing it.
 *
 * KanbanTask deliberately has no relation property for these. `updateTask`
 * assigns the DTO onto the entity and saves it, and a relation array in that
 * path would have TypeORM writing join rows as a side effect of a title edit.
 */
@Entity('kanban_task_tags')
@Unique('UQ_kanban_task_tag', ['taskId', 'tagId'])
export class KanbanTaskTag {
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
  tagId: string;

  @ManyToOne(() => KanbanTag, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tagId' })
  tag: KanbanTag;

  @CreateDateColumn()
  createdAt: Date;
}
