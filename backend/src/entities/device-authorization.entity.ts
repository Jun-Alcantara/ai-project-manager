import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from './user.entity';

export type DeviceAuthorizationStatus =
  | 'pending'
  | 'approved'
  | 'denied'
  | 'claimed';

/**
 * One attempt by a client to get a token without anyone copying one.
 *
 * The shape is RFC 8628's device authorization grant, narrowed to what we
 * actually need: the plugin is our own client, so there is no client
 * registration, no discovery metadata, and no scopes to negotiate. What remains
 * is the part that matters — the credential is minted in the browser, by
 * someone already signed in, and travels back over a channel the user never
 * sees.
 *
 * Two secrets, on purpose. `userCode` is short enough to read aloud and appears
 * in a URL; `deviceCodeHash` is the long one that actually authorises the
 * token, is never shown, and is stored hashed like any other credential.
 */
@Entity('device_authorizations')
export class DeviceAuthorization {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Short, human-readable, case-insensitive. Shown in the approval URL. */
  @Index({ unique: true })
  @Column()
  userCode: string;

  /** SHA-256 of the device code the client polls with. */
  @Index()
  @Column()
  deviceCodeHash: string;

  @Column({ type: 'varchar', default: 'pending' })
  status: DeviceAuthorizationStatus;

  /** Set when a signed-in user approves; whose token gets minted. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'userId' })
  user: User | null;

  /**
   * Held only until the client polls once, then cleared. The token exists in
   * this row for seconds, and never in a log, a URL, or a chat transcript.
   */
  @Column({ type: 'text', nullable: true })
  issuedToken: string | null;

  /** What the user is being asked to approve — shown on the approval page. */
  @Column({ type: 'varchar', nullable: true })
  hostLabel: string | null;

  @Column({ type: 'varchar', nullable: true })
  workspacePath: string | null;

  @Column({ type: 'varchar', nullable: true })
  clientLabel: string | null;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  approvedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;
}
