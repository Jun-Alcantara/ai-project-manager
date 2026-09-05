import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { Project } from '../entities/project.entity';
import {
  ProjectMember,
  type ProjectMemberRole,
} from '../entities/project-member.entity';
import { ProjectInvite } from '../entities/project-invite.entity';
import { Role } from '../entities/role.entity';
import { User } from '../entities/user.entity';
import { UsersService } from '../users/users.service';
import { ProjectsService } from './projects.service';
import { AuthService, type AuthUserView } from '../auth/auth.service';
import { RolesService } from '../roles/roles.service';
import { CreateInviteDto, AcceptInviteDto } from './dto/members.dto';

export interface MemberView {
  id: string;
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  /** Hex background for the initials avatar; null until one is drawn. */
  avatarColor: string | null;
  role: ProjectMemberRole;
  joinedAt: Date;
  /**
   * The account-wide role, which is what actually decides module access. The
   * `role` above is the older per-project owner/member distinction and still
   * governs who can remove members or revoke invites.
   */
  globalRoleId: string | null;
  globalRoleKey: string | null;
  globalRoleName: string | null;
}

export interface InviteView {
  id: string;
  token: string;
  url: string;
  role: ProjectMemberRole;
  /** Access role a new account gets. Null means the Developer default. */
  accessRoleId: string | null;
  accessRoleName: string | null;
  note: string | null;
  email: string | null;
  maxUses: number | null;
  useCount: number;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  status: 'active' | 'revoked' | 'expired' | 'used_up';
}

export interface PublicInviteView {
  token: string;
  role: ProjectMemberRole;
  accessRoleName: string | null;
  email: string | null;
  project: { id: string; name: string; avatarUrl: string | null };
  invitedBy: { firstName: string; lastName: string } | null;
  expiresAt: Date | null;
}

@Injectable()
export class MembersService {
  constructor(
    @InjectRepository(ProjectMember)
    private readonly memberRepo: Repository<ProjectMember>,
    @InjectRepository(ProjectInvite)
    private readonly inviteRepo: Repository<ProjectInvite>,
    @InjectRepository(Project)
    private readonly projectRepo: Repository<Project>,
    @InjectRepository(Role)
    private readonly roleRepo: Repository<Role>,
    private readonly projectsService: ProjectsService,
    private readonly usersService: UsersService,
    private readonly authService: AuthService,
    private readonly rolesService: RolesService,
    private readonly jwtService: JwtService,
  ) {}

  // ---------------------------------------------------------------- members

  async listMembers(projectId: string, userId: string): Promise<MemberView[]> {
    await this.projectsService.findOne(projectId, userId);

    const members = await this.memberRepo.find({
      where: { projectId },
      relations: { user: { role: true } },
      order: { createdAt: 'ASC' },
    });

    return members.map((member) => this.toMemberView(member));
  }

  async removeMember(
    projectId: string,
    targetUserId: string,
    actingUserId: string,
  ): Promise<void> {
    await this.projectsService.findOneAsOwner(projectId, actingUserId);

    const member = await this.memberRepo.findOne({
      where: { projectId, userId: targetUserId },
    });
    if (!member) {
      throw new NotFoundException('Member not found');
    }

    if (member.role === 'owner') {
      const ownerCount = await this.memberRepo.count({
        where: { projectId, role: 'owner' },
      });
      if (ownerCount <= 1) {
        throw new BadRequestException(
          'A project must keep at least one owner. Promote another member first.',
        );
      }
    }

    await this.memberRepo.remove(member);
  }

  async updateMemberRole(
    projectId: string,
    targetUserId: string,
    role: ProjectMemberRole,
    actingUserId: string,
  ): Promise<MemberView> {
    await this.projectsService.findOneAsOwner(projectId, actingUserId);

    const member = await this.memberRepo.findOne({
      where: { projectId, userId: targetUserId },
      relations: { user: true },
    });
    if (!member) {
      throw new NotFoundException('Member not found');
    }

    if (member.role === 'owner' && role !== 'owner') {
      const ownerCount = await this.memberRepo.count({
        where: { projectId, role: 'owner' },
      });
      if (ownerCount <= 1) {
        throw new BadRequestException(
          'A project must keep at least one owner.',
        );
      }
    }

    member.role = role;
    await this.memberRepo.save(member);
    return this.toMemberView(member);
  }

  // ---------------------------------------------------------------- invites

  async listInvites(projectId: string, userId: string): Promise<InviteView[]> {
    await this.projectsService.findOneAsOwner(projectId, userId);

    const invites = await this.inviteRepo.find({
      where: { projectId },
      relations: { accessRole: true },
      order: { createdAt: 'DESC' },
    });

    return invites.map((invite) => this.toInviteView(invite));
  }

  async createInvite(
    projectId: string,
    dto: CreateInviteDto,
    userId: string,
  ): Promise<InviteView> {
    await this.projectsService.findOneAsOwner(projectId, userId);

    const accessRole = await this.resolveInviteAccessRole(dto.accessRoleId);

    const expiresAt =
      dto.expiresInDays != null
        ? new Date(Date.now() + dto.expiresInDays * 24 * 60 * 60 * 1000)
        : null;

    const invite = await this.inviteRepo.save(
      this.inviteRepo.create({
        projectId,
        token: `inv_${randomBytes(24).toString('hex')}`,
        role: dto.role ?? 'member',
        accessRoleId: accessRole?.id ?? null,
        note: dto.note?.trim() || null,
        email: dto.email?.trim().toLowerCase() || null,
        maxUses: dto.maxUses ?? null,
        useCount: 0,
        expiresAt,
        revokedAt: null,
        createdByUserId: userId,
      }),
    );

    // `save` returns the row, not the relation — attach it so the response can
    // name the role rather than reporting a null the caller would misread.
    invite.accessRole = accessRole;
    return this.toInviteView(invite);
  }

  async revokeInvite(
    projectId: string,
    inviteId: string,
    userId: string,
  ): Promise<void> {
    await this.projectsService.findOneAsOwner(projectId, userId);

    const invite = await this.inviteRepo.findOne({
      where: { id: inviteId, projectId },
    });
    if (!invite) {
      throw new NotFoundException('Invite not found');
    }

    invite.revokedAt = invite.revokedAt ?? new Date();
    await this.inviteRepo.save(invite);
  }

  // ------------------------------------------------------- invite redemption

  /** Public lookup used by the invite landing page. */
  async getPublicInvite(token: string): Promise<PublicInviteView> {
    const invite = await this.loadUsableInvite(token);

    const project = await this.projectRepo.findOne({
      where: { id: invite.projectId },
    });
    if (!project) {
      throw new NotFoundException('This invite is no longer valid');
    }

    const inviter = await this.usersService.findById(invite.createdByUserId);

    return {
      token: invite.token,
      role: invite.role,
      accessRoleName: invite.accessRole?.name ?? null,
      email: invite.email,
      project: {
        id: project.id,
        name: project.name,
        avatarUrl: project.avatarUrl,
      },
      invitedBy: inviter
        ? { firstName: inviter.firstName, lastName: inviter.lastName }
        : null,
      expiresAt: invite.expiresAt,
    };
  }

  /** Register a brand-new user through an invite link and join the project. */
  async acceptInviteWithRegistration(
    token: string,
    dto: AcceptInviteDto,
  ): Promise<{
    token: string;
    user: AuthUserView;
    projectId: string;
  }> {
    const invite = await this.loadUsableInvite(token);
    const email = dto.email.trim().toLowerCase();

    if (invite.email && invite.email !== email) {
      throw new ForbiddenException(
        `This invite is reserved for ${invite.email}.`,
      );
    }

    const existing = await this.usersService.findByEmail(email);
    if (existing) {
      throw new ConflictException(
        'An account with this email already exists. Log in, then open the invite link again to join.',
      );
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = await this.usersService.create({
      email,
      firstName: dto.firstName,
      lastName: dto.lastName,
      passwordHash,
      // Null falls through to the Developer default inside UsersService.
      roleId: invite.accessRoleId ?? undefined,
    });

    await this.addMembership(invite, user.id);

    return {
      token: this.jwtService.sign({ sub: user.id, email: user.email }),
      // The same shape login returns — the client adopts this session directly,
      // and without the permissions it would render an empty sidebar.
      user: await this.authService.me(user.id),
      projectId: invite.projectId,
    };
  }

  /** Join via an invite link while already signed in. */
  async joinWithExistingAccount(
    token: string,
    userId: string,
  ): Promise<{ projectId: string; alreadyMember: boolean }> {
    const invite = await this.loadUsableInvite(token);

    const user = await this.usersService.findById(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (invite.email && invite.email !== user.email.toLowerCase()) {
      throw new ForbiddenException(
        `This invite is reserved for ${invite.email}.`,
      );
    }

    const existingMembership = await this.memberRepo.findOne({
      where: { projectId: invite.projectId, userId },
    });
    if (existingMembership) {
      // Already in — don't burn a use of the link.
      return { projectId: invite.projectId, alreadyMember: true };
    }

    await this.addMembership(invite, userId);
    return { projectId: invite.projectId, alreadyMember: false };
  }

  // ---------------------------------------------------------------- helpers

  /**
   * Validates the access role an invite hands out. Super Admin is refused on
   * purpose: an invite link can be forwarded, and full access to every project
   * should be a deliberate act on the Users page, not something that rides
   * along in a URL.
   */
  private async resolveInviteAccessRole(
    accessRoleId: string | undefined,
  ): Promise<Role | null> {
    if (!accessRoleId) return null;

    const role = await this.roleRepo.findOne({ where: { id: accessRoleId } });
    if (!role) {
      throw new NotFoundException('Access role not found');
    }
    if (this.rolesService.isSuperAdmin(role)) {
      throw new ForbiddenException(
        'Super Admin cannot be granted through an invite link. Invite the person, then promote them from the Users page.',
      );
    }

    return role;
  }

  private async addMembership(
    invite: ProjectInvite,
    userId: string,
  ): Promise<void> {
    await this.memberRepo.save(
      this.memberRepo.create({
        projectId: invite.projectId,
        userId,
        role: invite.role,
      }),
    );

    invite.useCount += 1;
    await this.inviteRepo.save(invite);
  }

  private async loadUsableInvite(token: string): Promise<ProjectInvite> {
    const invite = await this.inviteRepo.findOne({
      where: { token },
      relations: { accessRole: true },
    });
    if (!invite) {
      throw new NotFoundException('This invite link is not valid');
    }

    const status = this.inviteStatus(invite);
    if (status === 'revoked') {
      throw new ForbiddenException('This invite link has been revoked');
    }
    if (status === 'expired') {
      throw new ForbiddenException('This invite link has expired');
    }
    if (status === 'used_up') {
      throw new ForbiddenException(
        'This invite link has already been used the maximum number of times',
      );
    }

    return invite;
  }

  private inviteStatus(invite: ProjectInvite): InviteView['status'] {
    if (invite.revokedAt) return 'revoked';
    if (invite.expiresAt && invite.expiresAt.getTime() <= Date.now()) {
      return 'expired';
    }
    if (invite.maxUses != null && invite.useCount >= invite.maxUses) {
      return 'used_up';
    }
    return 'active';
  }

  private toInviteView(invite: ProjectInvite): InviteView {
    const frontendUrl = (
      process.env.FRONTEND_URL ?? 'http://localhost:3000'
    ).replace(/\/$/, '');

    return {
      id: invite.id,
      token: invite.token,
      url: `${frontendUrl}/invite/${invite.token}`,
      role: invite.role,
      accessRoleId: invite.accessRoleId,
      accessRoleName: invite.accessRole?.name ?? null,
      note: invite.note,
      email: invite.email,
      maxUses: invite.maxUses,
      useCount: invite.useCount,
      expiresAt: invite.expiresAt,
      revokedAt: invite.revokedAt,
      createdAt: invite.createdAt,
      status: this.inviteStatus(invite),
    };
  }

  private toMemberView(member: ProjectMember & { user?: User }): MemberView {
    return {
      id: member.id,
      userId: member.userId,
      email: member.user?.email ?? '',
      firstName: member.user?.firstName ?? '',
      lastName: member.user?.lastName ?? '',
      avatarColor: member.user?.avatarColor ?? null,
      role: member.role,
      joinedAt: member.createdAt,
      globalRoleId: member.user?.roleId ?? null,
      globalRoleKey: member.user?.role?.key ?? null,
      globalRoleName: member.user?.role?.name ?? null,
    };
  }
}
