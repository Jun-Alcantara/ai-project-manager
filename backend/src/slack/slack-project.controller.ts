import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import {
  RequireModule,
  RequireSuperAdmin,
} from '../roles/require-module.decorator';
import { RolesService } from '../roles/roles.service';
import { SlackService } from './slack.service';

/**
 * Managing the connection — and DMing the workspace as the bot — is Super
 * Admin only. Reading which workspaces are connected is not: any role with the
 * Slack module gets that, so the settings page can show non-admins whether the
 * integration is live without handing them the controls.
 */
const SLACK_ADMIN_ONLY = 'Only a Super Admin can manage the Slack integration.';

/** What JwtAuthGuard leaves on the request. */
interface RequestWithUser extends Request {
  user: { id: string; email: string };
}

@Controller('api/projects/:projectId/slack')
@RequireModule('slack')
export class SlackProjectController {
  constructor(
    private readonly slackService: SlackService,
    private readonly jwtService: JwtService,
    private readonly rolesService: RolesService,
  ) {}

  /**
   * Starts the install redirect. Authenticated by a token in the query string
   * rather than a header, because this is a top-level browser navigation — so
   * `ModuleAccessGuard` has no `req.user` to read and the role check is done
   * by hand here instead.
   */
  @Get('oauth')
  async startOAuth(
    @Param('projectId') projectId: string,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    if (!token) {
      throw new UnauthorizedException('Token query parameter is required');
    }

    let payload: { sub: string };
    try {
      payload = this.jwtService.verify<{ sub: string }>(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    const role = await this.rolesService.loadUserRole(payload.sub);
    if (!this.rolesService.isSuperAdmin(role)) {
      throw new ForbiddenException(SLACK_ADMIN_ONLY);
    }

    const state = Buffer.from(
      JSON.stringify({
        projectId,
        redirect: `/projects/${projectId}/settings/slack`,
      }),
    ).toString('base64');

    const url = this.slackService.getAuthorizationUrl(state);
    res.redirect(url);
  }

  @Get('workspaces')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async listWorkspaces(@Param('projectId') projectId: string) {
    return this.slackService.getWorkspaces(projectId);
  }

  // ------------------------------------------------------------ notifications
  //
  // Not Super Admin gated: these are each caller's own delivery settings, and
  // every route below acts on `req.user.id` rather than an id from the path, so
  // there is no way to read or change someone else's.

  @Get('notifications')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async getNotificationStatus(
    @Param('projectId') projectId: string,
    @Req() req: RequestWithUser,
  ) {
    return this.slackService.getNotificationStatus(
      projectId,
      req.user.id,
      req.user.email,
    );
  }

  @Patch('notifications')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async setNotificationPreference(
    @Param('projectId') projectId: string,
    @Req() req: RequestWithUser,
    @Body() body: { dmEnabled?: unknown },
  ) {
    if (typeof body.dmEnabled !== 'boolean') {
      throw new BadRequestException('dmEnabled must be a boolean.');
    }
    await this.slackService.setDmEnabled(
      projectId,
      req.user.id,
      body.dmEnabled,
    );
    return this.slackService.getNotificationStatus(
      projectId,
      req.user.id,
      req.user.email,
    );
  }

  @Post('notifications/verify')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async startEmailVerification(
    @Param('projectId') projectId: string,
    @Req() req: RequestWithUser,
    @Body() body: { email?: unknown },
  ) {
    if (typeof body.email !== 'string') {
      throw new BadRequestException('email must be a string.');
    }
    return this.slackService.startEmailVerification(
      projectId,
      req.user.id,
      body.email,
    );
  }

  @Post('notifications/confirm')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async confirmEmailVerification(
    @Param('projectId') projectId: string,
    @Req() req: RequestWithUser,
    @Body() body: { code?: unknown },
  ) {
    if (typeof body.code !== 'string') {
      throw new BadRequestException('code must be a string.');
    }
    await this.slackService.confirmEmailVerification(
      projectId,
      req.user.id,
      body.code,
    );
    return this.slackService.getNotificationStatus(
      projectId,
      req.user.id,
      req.user.email,
    );
  }

  @Delete('notifications/link')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  async unlinkSlackAccount(
    @Param('projectId') projectId: string,
    @Req() req: RequestWithUser,
  ) {
    await this.slackService.unlinkSlackAccount(projectId, req.user.id);
    return this.slackService.getNotificationStatus(
      projectId,
      req.user.id,
      req.user.email,
    );
  }

  @Delete('workspaces/:id')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  @RequireSuperAdmin(SLACK_ADMIN_ONLY)
  @HttpCode(HttpStatus.NO_CONTENT)
  async disconnectWorkspace(
    @Param('projectId') projectId: string,
    @Param('id') workspaceId: string,
  ) {
    await this.slackService.disconnectWorkspace(workspaceId, projectId);
  }
}
