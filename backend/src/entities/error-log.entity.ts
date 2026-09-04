import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * One failed request, as recorded by AllExceptionsFilter.
 *
 * Only 5xx rows are written — a deliberate `BadRequestException` is a working
 * validation, not a fault, and there are 222 of those throws in this codebase.
 *
 * Nothing user-submitted is stored. No request body, no headers, no query
 * values beyond what is already in the path: a Super Admin can read this table,
 * and a login or token endpoint failing mid-request would otherwise write
 * credentials into it in plaintext.
 */
@Entity('error_logs')
// Named to match the migration exactly. Development creates these through
// synchronize and production through the migration; if the two disagreed on a
// name, a database would end up carrying both copies of the same index.
@Index('IDX_error_logs_createdAt', ['createdAt'])
export class ErrorLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Always >= 500 today, but stored rather than implied so the capture rule can widen. */
  @Index('IDX_error_logs_status')
  @Column({ type: 'int' })
  status: number;

  @Column({ type: 'varchar', length: 10 })
  method: string;

  /** `originalUrl` — the path with its query string, as the client sent it. */
  @Column({ type: 'text' })
  path: string;

  /** The exception's class name: `TypeError`, `QueryFailedError`, `HttpException`. */
  @Column({ type: 'varchar' })
  name: string;

  @Column({ type: 'text' })
  message: string;

  /** Null when whatever was thrown wasn't an Error and so carried no stack. */
  @Column({ type: 'text', nullable: true })
  stack: string | null;

  /**
   * No foreign key, deliberately. A CASCADE would erase a person's error
   * history the moment their account is deleted, which is exactly the history
   * you would want to read afterwards. Null for an unauthenticated request.
   */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  /** Resolved at write time, so a deleted account still reads as a name. */
  @Column({ type: 'varchar', nullable: true })
  userEmail: string | null;

  @CreateDateColumn({ type: 'timestamp with time zone' })
  createdAt: Date;
}
