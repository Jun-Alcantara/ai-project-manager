import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RealtimeService } from '../events/realtime.service';
import { openSseStream, verifyStreamToken } from '../events/sse';
import { NotificationsService } from './notifications.service';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

/**
 * Account-wide rather than per-project: the inbox lives in the sidebar, which
 * is on screen whether or not a project is open. Not behind ModuleAccessGuard
 * for the same reason — there is no one module this belongs to.
 */
@Controller('api/notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly jwtService: JwtService,
    private readonly realtime: RealtimeService,
  ) {}

  /**
   * Outside the guard on purpose: `EventSource` cannot send an Authorization
   * header, so this one authenticates from the query string instead. The
   * stream carries only the caller's own notices, so there is nothing to
   * scope beyond the token itself.
   */
  @Get('stream')
  stream(
    @Query('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): void {
    const userId = verifyStreamToken(this.jwtService, token);
    openSseStream(req, res, (send) =>
      this.realtime.subscribeToUser(userId, send),
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  list(@Req() req: AuthenticatedRequest) {
    return this.notifications.list(req.user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Get('unread-count')
  async unreadCount(@Req() req: AuthenticatedRequest) {
    return { count: await this.notifications.countUnread(req.user.id) };
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/read')
  markRead(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.notifications.markRead(req.user.id, id);
  }

  @UseGuards(JwtAuthGuard)
  @Post('read-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  markAllRead(@Req() req: AuthenticatedRequest) {
    return this.notifications.markAllRead(req.user.id);
  }
}
