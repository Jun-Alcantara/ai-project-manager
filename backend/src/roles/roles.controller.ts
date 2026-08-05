import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from './module-access.guard';
import { RequireSuperAdmin } from './require-module.decorator';
import { RolesService } from './roles.service';
import { MODULES } from '../common/modules';
import { UpdateRolePermissionsDto, AssignRoleDto } from './dto/roles.dto';

@Controller('api/roles')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  /**
   * Readable by any signed-in user: the Users page shows everyone's role, and
   * the permission matrix is only rendered read-only for non-admins.
   */
  @Get()
  list() {
    return this.rolesService.listRoles();
  }

  /** The catalogue the permission matrix is drawn from. */
  @Get('modules')
  modules() {
    return MODULES;
  }

  @Patch(':roleId/permissions')
  @RequireSuperAdmin()
  updatePermissions(
    @Param('roleId') roleId: string,
    @Body() dto: UpdateRolePermissionsDto,
  ) {
    return this.rolesService.updatePermissions(roleId, dto.permissions);
  }

  @Patch('assign/:userId')
  @RequireSuperAdmin()
  @HttpCode(HttpStatus.NO_CONTENT)
  async assign(@Param('userId') userId: string, @Body() dto: AssignRoleDto) {
    await this.rolesService.assignRole(userId, dto.roleId);
  }
}
