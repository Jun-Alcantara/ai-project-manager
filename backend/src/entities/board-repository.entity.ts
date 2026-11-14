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
import { KanbanBoard } from './kanban-board.entity';
import { Repository } from './repository.entity';

/**
 * A repository linked to one board. A board may link any number of them, and
 * two boards may link the same one — there are no roles here, unlike
 * `project_repositories`; `position` is only the order they are listed in.
 */
@Entity('board_repositories')
@Unique('UQ_board_repositories_board_repository', ['boardId', 'repositoryId'])
export class BoardRepository {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('IDX_board_repositories_boardId')
  @Column()
  boardId: string;

  @ManyToOne(() => KanbanBoard, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'boardId',
    foreignKeyConstraintName: 'FK_board_repositories_board',
  })
  board: KanbanBoard;

  @Index('IDX_board_repositories_repositoryId')
  @Column()
  repositoryId: string;

  @ManyToOne(() => Repository, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'repositoryId',
    foreignKeyConstraintName: 'FK_board_repositories_repository',
  })
  repository: Repository;

  @Column({ type: 'integer', default: 0 })
  position: number;

  @CreateDateColumn()
  createdAt: Date;
}
