import { Injectable, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../entities/user.entity';
import { randomAvatarColor } from '../common/avatar-colors';
import { RolesService } from '../roles/roles.service';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    private readonly rolesService: RolesService,
  ) {}

  async findByEmail(email: string): Promise<User | null> {
    return this.usersRepository.findOne({ where: { email } });
  }

  async findById(id: string): Promise<User | null> {
    return this.usersRepository.findOne({ where: { id } });
  }

  async findByIdWithRole(id: string): Promise<User | null> {
    return this.usersRepository.findOne({
      where: { id },
      relations: { role: true },
    });
  }

  async create(data: {
    email: string;
    firstName: string;
    lastName: string;
    passwordHash: string;
    /** Set by an invite that names one; otherwise the Developer default. */
    roleId?: string;
  }): Promise<User> {
    const existing = await this.findByEmail(data.email);
    if (existing) {
      throw new ConflictException('Email already registered');
    }

    // Plain sign-ups start as a Developer. Reaching Super Admin is always a
    // deliberate act on the Users page — an invite cannot grant it.
    const roleId = data.roleId ?? (await this.rolesService.getDefaultRoleId());

    // Drawn once, here, and never changed — there is no UI for it. Set
    // explicitly rather than left to the column default so every account gets
    // its own colour instead of all of them sharing the fallback.
    const user = this.usersRepository.create({
      ...data,
      roleId,
      avatarColor: randomAvatarColor(),
    });
    return this.usersRepository.save(user);
  }
}
