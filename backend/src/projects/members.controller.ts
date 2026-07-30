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

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

@Controller('api/projects/:projectId')
@UseGuards(JwtAuthGuard)
export class MembersController {
  constructor(private readonly membersService: MembersService) {}

  @Get('members')
  listMembers(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.membersService.listMembers(projectId, req.user.id);
  }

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

  @Delete('members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeMember(
    @Param('projectId') projectId: string,
    @Param('userId') userId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.membersService.removeMember(projectId, userId, req.user.id);
  }

  @Get('invites')
  listInvites(
    @Param('projectId') projectId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.membersService.listInvites(projectId, req.user.id);
  }

  @Post('invites')
  createInvite(
    @Param('projectId') projectId: string,
    @Body() dto: CreateInviteDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.membersService.createInvite(projectId, dto, req.user.id);
  }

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
