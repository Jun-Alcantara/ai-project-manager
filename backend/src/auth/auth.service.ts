import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { UsersService } from '../users/users.service';
import { RolesService } from '../roles/roles.service';
import { User } from '../entities/user.entity';
import type { ModuleKey } from '../common/modules';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';

export interface AuthUserView {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  /** Hex background for the initials avatar; null until one is drawn. */
  avatarColor: string | null;
  roleId: string | null;
  roleKey: string | null;
  roleName: string | null;
  isSuperAdmin: boolean;
  permissions: ModuleKey[];
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly rolesService: RolesService,
    private readonly jwtService: JwtService,
  ) {}

  async me(userId: string): Promise<AuthUserView> {
    const user = await this.usersService.findByIdWithRole(userId);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return this.toUserView(user);
  }

  /**
   * The shape every auth response returns. Permissions ride along so the client
   * can draw the right sidebar on the first paint; the server enforces them
   * regardless of what the client believes.
   */
  toUserView(user: User): AuthUserView {
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      avatarColor: user.avatarColor,
      roleId: user.roleId ?? null,
      roleKey: user.role?.key ?? null,
      roleName: user.role?.name ?? null,
      isSuperAdmin: this.rolesService.isSuperAdmin(user.role),
      permissions: this.rolesService.permissionsFor(user.role),
    };
  }

  async register(dto: RegisterDto) {
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = await this.usersService.create({
      email: dto.email,
      firstName: dto.firstName,
      lastName: dto.lastName,
      passwordHash,
    });

    const token = this.signToken(user.id, user.email);
    return { token, user: await this.me(user.id) };
  }

  async login(dto: LoginDto) {
    const user = await this.usersService.findByEmail(dto.email);
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const token = this.signToken(user.id, user.email);
    return { token, user: await this.me(user.id) };
  }

  private signToken(userId: string, email: string): string {
    return this.jwtService.sign({ sub: userId, email });
  }
}
