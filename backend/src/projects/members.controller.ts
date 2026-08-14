import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request } from 'express';
import { MembersService } from './members.service';
import { CreateInviteDto, UpdateMemberRoleDto } from './dto/members.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

@Controller('api/projects/:projectId')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
export class MembersController {
  constructor(private readonly membersService: MembersService) {}

  /**
   * Not behind the Users module. Reading who is on the project is what fills the
   * kanban assignee picker and comment mentions — gating it would break the
   * board for everyone who cannot administer members.
   */
  @Get('members')
  listMembers(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.membersService.listMembers(projectId, req.user.id);
  }

  @RequireModule('users')
  @Patch('members/:userId')
  updateMemberRole(
    @Param('projectId') projectId: string,
    @Param('userId') userId: string,
    @Body() dto: UpdateMemberRoleDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.membersService.updateMemberRole(
      projectId,
      userId,
      dto.role,
      req.user.id,
    );
  }

  @RequireModule('users')
  @Delete('members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeMember(
    @Param('projectId') projectId: string,
    @Param('userId') userId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.membersService.removeMember(projectId, userId, req.user.id);
  }

  @RequireModule('users')
  @Get('invites')
  listInvites(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.membersService.listInvites(projectId, req.user.id);
  }

  @RequireModule('users')
  @Post('invites')
  createInvite(
    @Param('projectId') projectId: string,
    @Body() dto: CreateInviteDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.membersService.createInvite(projectId, dto, req.user.id);
  }

  @RequireModule('users')
  @Delete('invites/:inviteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeInvite(
    @Param('projectId') projectId: string,
    @Param('inviteId') inviteId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.membersService.revokeInvite(projectId, inviteId, req.user.id);
  }
}
