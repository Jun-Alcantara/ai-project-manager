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
import { GitService } from './git.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ConfigService } from '@nestjs/config';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

@Controller('api')
export class GitController {
  constructor(
    private readonly gitService: GitService,
    private readonly configService: ConfigService,
  ) {}

  private repositoriesUrl(query: string): string {
    const frontend = this.configService.get<string>(
      'FRONTEND_URL',
      'http://localhost:3000',
    );
    return `${frontend}/repositories?${query}`;
  }

  // The path is registered as the callback URL on the GitHub OAuth app, so it
  // stays under /auth/github rather than moving with the rest of the routes.
  @Get('auth/github')
  @UseGuards(JwtAuthGuard)
  redirectToGitHub(@Res() res: Response) {
    return res.redirect(this.gitService.getAuthorizationUrl());
  }

  @Get('auth/github/callback')
  @UseGuards(JwtAuthGuard)
  async handleCallback(
    @Query('code') code: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
  ) {
    if (!code) {
      return res.redirect(this.repositoriesUrl('error=no_code'));
    }

    try {
      await this.gitService.handleCallback(code, req.user.id);
      return res.redirect(this.repositoriesUrl('connected=true'));
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'oauth_failed';
      return res.redirect(
        this.repositoriesUrl(`error=${encodeURIComponent(errorMessage)}`),
      );
    }
  }

  @Get('git/accounts')
  @UseGuards(JwtAuthGuard)
  getAccounts(@Req() req: AuthenticatedRequest) {
    return this.gitService.getAccounts(req.user.id);
  }

  @Post('git/accounts/github/token')
  @UseGuards(JwtAuthGuard)
  connectGitHubToken(
    @Body('token') token: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.gitService.connectWithToken(token, req.user.id);
  }

  @Post('git/accounts/bitbucket/api-token')
  @UseGuards(JwtAuthGuard)
  connectBitbucketApiToken(
    @Body('email') email: string,
    @Body('apiToken') apiToken: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.gitService.connectBitbucketApiToken(
      email,
      apiToken,
      req.user.id,
    );
  }

  @Delete('git/accounts/:id')
  @UseGuards(JwtAuthGuard)
  disconnectAccount(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.gitService.disconnectAccount(id, req.user.id);
  }

  @Get('git/accounts/:id/repositories')
  @UseGuards(JwtAuthGuard)
  getRepositories(@Param('id') id: string) {
    return this.gitService.getRepositories(id);
  }

  @Post('git/accounts/:id/sync')
  @UseGuards(JwtAuthGuard)
  syncRepositories(@Param('id') id: string) {
    return this.gitService.syncRepositories(id);
  }
}
