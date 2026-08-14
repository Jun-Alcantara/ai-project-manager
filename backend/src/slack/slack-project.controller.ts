import {
  Controller,
  Get,
  Delete,
  Param,
  Query,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';
import { SlackService } from './slack.service';

@Controller('api/projects/:projectId/slack')
@RequireModule('slack')
export class SlackProjectController {
  constructor(
    private readonly slackService: SlackService,
    private readonly jwtService: JwtService,
  ) {}

  @Get('oauth')
  startOAuth(
    @Param('projectId') projectId: string,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    if (!token) {
      throw new UnauthorizedException('Token query parameter is required');
    }

    try {
      this.jwtService.verify(token);
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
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

  @Delete('workspaces/:id')
  @UseGuards(JwtAuthGuard, ModuleAccessGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async disconnectWorkspace(
    @Param('projectId') projectId: string,
    @Param('id') workspaceId: string,
  ) {
    await this.slackService.disconnectWorkspace(workspaceId, projectId);
  }
}
