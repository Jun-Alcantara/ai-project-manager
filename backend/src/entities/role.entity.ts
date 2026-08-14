import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { ModuleKey } from '../common/modules';

/** Keys of the roles seeded on boot. Code may branch on these; others are data. */
export const SUPER_ADMIN_ROLE_KEY = 'super_admin';
export const DEVELOPER_ROLE_KEY = 'developer';

/**
 * A named set of module permissions, global to the account rather than scoped
 * to one project: a Super Admin is a Super Admin everywhere they are a member.
 *
 * Permissions are data so they can be retuned from the Users page without a
 * deploy. The Super Admin row is the exception — it is recomputed to every
 * module on boot, because "full access" that can be edited down is a trap.
 */
@Entity('roles')
export class Role {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  key: string;

  @Column()
  name: string;

  @Column({ type: 'varchar', nullable: true })
  description: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  permissions: ModuleKey[];

  /** Seeded roles cannot be deleted, and their key cannot change. */
  @Column({ default: false })
  isSystem: boolean;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
