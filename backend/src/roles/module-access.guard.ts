import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { ModuleKey } from '../common/modules';
import { MODULES } from '../common/modules';
import { RolesService } from './roles.service';
import {
  DEFAULT_SUPER_ADMIN_MESSAGE,
  REQUIRED_MODULE_KEY,
  REQUIRE_SUPER_ADMIN_KEY,
} from './require-module.decorator';

interface RequestWithUser extends Request {
  user?: {
    id: string;
    email: string;
    roleKey?: string | null;
    permissions?: ModuleKey[];
  };
}

/**
 * Enforces the module permissions of the caller's global role.
 *
 * Runs after JwtAuthGuard, which is what puts the resolved role on the request.
 * A route with no `@RequireModule` is not a module route (login, uploads, the
 * project list) and passes straight through.
 */
@Injectable()
export class ModuleAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rolesService: RolesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const superAdminOnly = this.reflector.getAllAndOverride<boolean | string>(
      REQUIRE_SUPER_ADMIN_KEY,
      [context.getHandler(), context.getClass()],
    );
    const required = this.reflector.getAllAndOverride<ModuleKey>(
      REQUIRED_MODULE_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!superAdminOnly && !required) return true;

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException();
    }

    // The strategy normally attaches these; fall back to a lookup so a route
    // authenticated some other way still gets checked rather than waved past.
    let permissions = user.permissions;
    let roleKey = user.roleKey;
    if (!permissions) {
      const role = await this.rolesService.loadUserRole(user.id);
      permissions = this.rolesService.permissionsFor(role);
      roleKey = role?.key ?? null;
      user.permissions = permissions;
      user.roleKey = roleKey;
    }

    if (superAdminOnly && !this.rolesService.isSuperAdminKey(roleKey)) {
      throw new ForbiddenException(
        typeof superAdminOnly === 'string'
          ? superAdminOnly
          : DEFAULT_SUPER_ADMIN_MESSAGE,
      );
    }

    if (required && !permissions.includes(required)) {
      const label =
        MODULES.find((module) => module.key === required)?.label ?? required;
      throw new ForbiddenException(
        `Your role does not have access to ${label}.`,
      );
    }

    return true;
  }
}
