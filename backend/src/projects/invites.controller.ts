import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request } from 'express';
import { MembersService } from './members.service';
import { AcceptInviteDto } from './dto/members.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

/**
 * Public invite-link endpoints. `GET` and `accept` are unauthenticated by
 * design — the person following the link does not have an account yet.
 */
@Controller('api/invites')
export class InvitesController {
  constructor(private readonly membersService: MembersService) {}

  @Get(':token')
  getInvite(@Param('token') token: string) {
    return this.membersService.getPublicInvite(token);
  }

  @Post(':token/accept')
  @HttpCode(HttpStatus.CREATED)
  accept(@Param('token') token: string, @Body() dto: AcceptInviteDto) {
    return this.membersService.acceptInviteWithRegistration(token, dto);
  }

  @Post(':token/join')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  join(@Param('token') token: string, @Req() req: AuthenticatedRequest) {
    return this.membersService.joinWithExistingAccount(token, req.user.id);
  }
}
