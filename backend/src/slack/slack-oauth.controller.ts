import {
  Controller,
  Get,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { SlackService } from './slack.service';

@Controller('api/slack')
export class SlackOAuthController {
  constructor(private readonly slackService: SlackService) {}

  @Get('oauth/callback')
  async oauthCallback(@Req() req: Request, @Res() res: Response) {
    const code = req.query.code as string;
    const stateParam = req.query.state as string;

    if (!code) {
      res.status(400).json({ message: 'Missing authorization code' });
      return;
    }

    let projectId: string;
    let redirect = '/projects';

    try {
      const decoded = JSON.parse(
        Buffer.from(stateParam ?? '', 'base64').toString('utf8'),
      ) as { projectId: string; redirect?: string };
      projectId = decoded.projectId;
      redirect = decoded.redirect || redirect;
    } catch {
      res.status(400).json({ message: 'Invalid state parameter' });
      return;
    }

    try {
      const workspace = await this.slackService.handleOAuthCallback(
        code,
        projectId,
      );
      const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:3000';
      res.redirect(
        `${frontendUrl}${redirect}?connected=true&team=${encodeURIComponent(workspace.teamName)}`,
      );
    } catch (err) {
      const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:3000';
      res.redirect(
        `${frontendUrl}${redirect}?error=${encodeURIComponent(err instanceof Error ? err.message : 'OAuth failed')}`,
      );
    }
  }
}
