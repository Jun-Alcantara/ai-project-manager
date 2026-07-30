import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { DeviceAuthService } from './device-auth.service';
import { StartDeviceAuthDto } from './dto/start-device-auth.dto';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

/**
 * Browser-approved tokens.
 *
 * `start` and `poll` are deliberately unauthenticated — the client has no
 * credential yet, which is the whole problem being solved. What protects them
 * is that neither returns anything useful until a *signed-in* user approves the
 * matching code, and the device code is a 256-bit secret the client generated
 * nothing else can guess.
 */
@Controller('api/mcp/device')
export class DeviceAuthController {
  constructor(private readonly deviceAuth: DeviceAuthService) {}

  @Post('start')
  @HttpCode(HttpStatus.CREATED)
  async start(@Body() dto: StartDeviceAuthDto) {
    const { userCode, deviceCode, verificationUrl, expiresAt, pollIntervalSeconds } =
      await this.deviceAuth.start({
        hostLabel: dto.hostLabel,
        workspacePath: dto.workspacePath,
        clientLabel: dto.clientLabel,
      });
    return { userCode, deviceCode, verificationUrl, expiresAt, pollIntervalSeconds };
  }

  @Post('poll')
  @HttpCode(HttpStatus.OK)
  async poll(@Body() body: { deviceCode?: string }) {
    if (!body?.deviceCode) return { status: 'unknown' };
    return this.deviceAuth.poll(body.deviceCode);
  }

  /** Read by the approval page so it can say what is being approved. */
  @Get(':userCode')
  @UseGuards(JwtAuthGuard)
  async describe(@Param('userCode') userCode: string) {
    return this.deviceAuth.describe(userCode);
  }

  @Post(':userCode/approve')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async approve(
    @Param('userCode') userCode: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.deviceAuth.approve(userCode, req.user.id);
  }

  @Post(':userCode/deny')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async deny(@Param('userCode') userCode: string) {
    return this.deviceAuth.deny(userCode);
  }
}
