import {
  Controller,
  Get,
  Delete,
  Post,
  Param,
  Query,
  Body,
  UseGuards,
  Req,
  Res,
} from '@nestjs/common';
import type { Response, Request } from 'express';
import { GitHubService } from './github.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ConfigService } from '@nestjs/config';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

@Controller('api')
export class GitHubController {
  constructor(
    private readonly githubService: GitHubService,
    private readonly configService: ConfigService,
  ) {}

  @Get('auth/github')
  @UseGuards(JwtAuthGuard)
  redirectToGitHub(@Res() res: Response) {
    const url = this.githubService.getAuthorizationUrl();
    return res.redirect(url);
  }

  @Get('auth/github/callback')
  @UseGuards(JwtAuthGuard)
  async handleCallback(
    @Query('code') code: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    if (!code) {
      return res.redirect(
        `${this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000')}/repositories?error=no_code`,
      );
    }

    try {
      await this.githubService.handleCallback(code, req.user.id);
      return res.redirect(
        `${this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000')}/repositories?connected=true`,
      );
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'oauth_failed';
      const message = encodeURIComponent(errorMessage);
      return res.redirect(
        `${this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000')}/repositories?error=${message}`,
      );
    }
  }

  @Get('github/accounts')
  @UseGuards(JwtAuthGuard)
  getAccounts(@Req() req: AuthenticatedRequest) {
    return this.githubService.getAccounts(req.user.id);
  }

  @Post('github/accounts/token')
  @UseGuards(JwtAuthGuard)
  connectWithToken(
    @Body('token') token: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.githubService.connectWithToken(token, req.user.id);
  }

  @Delete('github/accounts/:id')
  @UseGuards(JwtAuthGuard)
  disconnectAccount(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.githubService.disconnectAccount(id, req.user.id);
  }

  @Get('github/accounts/:id/repositories')
  @UseGuards(JwtAuthGuard)
  getRepositories(@Param('id') id: string) {
    return this.githubService.getRepositories(id);
  }

  @Post('github/accounts/:id/sync')
  @UseGuards(JwtAuthGuard)
  syncRepositories(@Param('id') id: string) {
    return this.githubService.syncRepositories(id);
  }
}
