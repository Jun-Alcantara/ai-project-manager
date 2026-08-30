import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import {
  Role,
  SUPER_ADMIN_ROLE_KEY,
  DEVELOPER_ROLE_KEY,
} from '../entities/role.entity';
import { User } from '../entities/user.entity';
import { MODULE_KEYS, isModuleKey, type ModuleKey } from '../common/modules';

/**
 * The account that gets Super Admin on boot. Overridable so a different
 * deployment does not inherit this repository's owner.
 */
const DEFAULT_SUPER_ADMIN_EMAIL = 'junalcantara.dev@gmail.com';

/**
 * What a Developer starts with. Project Context, Chat and Kanban are the work
 * itself; Agent Connection is how they point their own Claude Code at it, which
 * is why it is not folded into General Settings.
 */
const DEVELOPER_DEFAULT_PERMISSIONS: ModuleKey[] = [
  'project_context',
  'chat',
  'kanban',
  'documents',
  'agent_connection',
];

export interface RoleView {
  id: string;
  key: string;
  name: string;
  description: string | null;
  permissions: ModuleKey[];
  isSystem: boolean;
  /** Full access by definition — the permission set is not editable. */
  isSuperAdmin: boolean;
  userCount: number;
}

@Injectable()
export class RolesService implements OnModuleInit {
  private readonly logger = new Logger(RolesService.name);

  constructor(
    @InjectRepository(Role)
    private readonly roleRepo: Repository<Role>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.seed();
    } catch (error) {
      this.logger.error(
        `Could not seed roles: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  // ------------------------------------------------------------------- seed

  private async seed(): Promise<void> {
    const superAdmin = await this.upsertSystemRole({
      key: SUPER_ADMIN_ROLE_KEY,
      name: 'Super Admin',
      description: 'Full access to every module in every project.',
      // Recomputed every boot: a new module must not silently be denied to the
      // role whose whole contract is "everything".
      permissions: [...MODULE_KEYS],
      overwritePermissions: true,
    });

    const developer = await this.upsertSystemRole({
      key: DEVELOPER_ROLE_KEY,
      name: 'Developer',
      description:
        'Project Context, Chat and Kanban, plus connecting their own coding agent.',
      permissions: DEVELOPER_DEFAULT_PERMISSIONS,
      // Only on creation — an admin who unticks a module should not have it
      // handed back on the next restart.
      overwritePermissions: false,
    });

    const superAdminEmail = (
      process.env.SUPER_ADMIN_EMAIL || DEFAULT_SUPER_ADMIN_EMAIL
    )
      .trim()
      .toLowerCase();

    const owner = await this.userRepo.findOne({
      where: { email: superAdminEmail },
    });
    if (owner && owner.roleId !== superAdmin.id) {
      owner.roleId = superAdmin.id;
      await this.userRepo.save(owner);
      this.logger.log(`Granted Super Admin to ${superAdminEmail}`);
    } else if (!owner) {
      this.logger.warn(
        `No account found for ${superAdminEmail} — Super Admin is unassigned until that user registers.`,
      );
    }

    // Everyone else lands on Developer. New registrations get the same default
    // in UsersService, so this only catches accounts predating roles.
    const backfilled = await this.userRepo.update(
      { roleId: IsNull() },
      { roleId: developer.id },
    );
    if (backfilled.affected) {
      this.logger.log(
        `Assigned the Developer role to ${backfilled.affected} existing account(s).`,
      );
    }
  }

  private async upsertSystemRole(params: {
    key: string;
    name: string;
    description: string;
    permissions: ModuleKey[];
    overwritePermissions: boolean;
  }): Promise<Role> {
    const existing = await this.roleRepo.findOne({
      where: { key: params.key },
    });

    if (!existing) {
      return this.roleRepo.save(
        this.roleRepo.create({
          key: params.key,
          name: params.name,
          description: params.description,
          permissions: params.permissions,
          isSystem: true,
        }),
      );
    }

    existing.isSystem = true;
    if (params.overwritePermissions) {
      existing.permissions = params.permissions;
    }
    return this.roleRepo.save(existing);
  }

  // ------------------------------------------------------------------ reads

  async getDefaultRoleId(): Promise<string | null> {
    const role = await this.roleRepo.findOne({
      where: { key: DEVELOPER_ROLE_KEY },
    });
    return role?.id ?? null;
  }

  async listRoles(): Promise<RoleView[]> {
    const roles = await this.roleRepo.find({ order: { createdAt: 'ASC' } });

    const counts = await this.userRepo
      .createQueryBuilder('user')
      .select('user.roleId', 'roleId')
      .addSelect('COUNT(*)', 'count')
      .where('user.roleId IS NOT NULL')
      .groupBy('user.roleId')
      .getRawMany<{ roleId: string; count: string }>();

    const countByRole = new Map(
      counts.map((row) => [row.roleId, Number(row.count)]),
    );

    return roles.map((role) => this.toRoleView(role, countByRole.get(role.id)));
  }

  /**
   * The permission set to enforce for a user. A Super Admin is resolved from
   * the role key rather than from the stored list, so the two can never drift.
   */
  permissionsFor(role: Role | null | undefined): ModuleKey[] {
    if (!role) return [];
    if (role.key === SUPER_ADMIN_ROLE_KEY) return [...MODULE_KEYS];
    return (role.permissions ?? []).filter(isModuleKey);
  }

  isSuperAdmin(role: Role | null | undefined): boolean {
    return this.isSuperAdminKey(role?.key);
  }

  isSuperAdminKey(key: string | null | undefined): boolean {
    return key === SUPER_ADMIN_ROLE_KEY;
  }

  async loadUserRole(userId: string): Promise<Role | null> {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: { role: true },
    });
    return user?.role ?? null;
  }

  // ----------------------------------------------------------------- writes

  async updatePermissions(
    roleId: string,
    permissions: string[],
  ): Promise<RoleView> {
    const role = await this.roleRepo.findOne({ where: { id: roleId } });
    if (!role) {
      throw new NotFoundException('Role not found');
    }

    if (role.key === SUPER_ADMIN_ROLE_KEY) {
      throw new BadRequestException(
        'Super Admin always has every module. Its permissions cannot be edited.',
      );
    }

    const unknown = permissions.filter((key) => !isModuleKey(key));
    if (unknown.length) {
      throw new BadRequestException(`Unknown module(s): ${unknown.join(', ')}`);
    }

    // Dedupe and store in the canonical module order so the payload is stable.
    role.permissions = MODULE_KEYS.filter((key) => permissions.includes(key));
    await this.roleRepo.save(role);

    return this.toRoleView(role);
  }

  async assignRole(targetUserId: string, roleId: string): Promise<void> {
    const [user, role] = await Promise.all([
      this.userRepo.findOne({
        where: { id: targetUserId },
        relations: { role: true },
      }),
      this.roleRepo.findOne({ where: { id: roleId } }),
    ]);

    if (!user) throw new NotFoundException('User not found');
    if (!role) throw new NotFoundException('Role not found');
    if (user.roleId === roleId) return;

    // Demoting the last Super Admin leaves nobody who can hand the role back.
    if (this.isSuperAdmin(user.role) && role.key !== SUPER_ADMIN_ROLE_KEY) {
      const remaining = await this.userRepo.count({
        where: { role: { key: SUPER_ADMIN_ROLE_KEY } },
        relations: { role: true },
      });
      if (remaining <= 1) {
        throw new ForbiddenException(
          'There must be at least one Super Admin. Promote someone else first.',
        );
      }
    }

    user.roleId = roleId;
    await this.userRepo.save(user);
  }

  // ---------------------------------------------------------------- helpers

  private toRoleView(role: Role, userCount = 0): RoleView {
    return {
      id: role.id,
      key: role.key,
      name: role.name,
      description: role.description,
      permissions: this.permissionsFor(role),
      isSystem: role.isSystem,
      isSuperAdmin: this.isSuperAdmin(role),
      userCount,
    };
  }
}
