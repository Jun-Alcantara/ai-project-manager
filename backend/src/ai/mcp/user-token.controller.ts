import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../../roles/module-access.guard';
import { RequireModule } from '../../roles/require-module.decorator';
import { TokenService } from './token.service';
import { CreateTokenDto } from './dto/create-token.dto';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

/**
 * Account-scoped MCP tokens. One token reaches every project the user is a
 * member of, so a client can list projects by name instead of being handed a
 * UUID up front.
 */
@Controller('api/mcp/tokens')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
@RequireModule('agent_connection')
export class UserTokenController {
  constructor(private readonly tokenService: TokenService) {}

  @Get()
  async list(@Req() req: AuthenticatedRequest) {
    const tokens = await this.tokenService.listForUser(req.user.id);
    return tokens.map((token) => ({
      id: token.id,
      name: token.name,
      tokenPrefix: token.tokenPrefix,
      lastUsedAt: token.lastUsedAt,
      createdAt: token.createdAt,
    }));
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Req() req: AuthenticatedRequest, @Body() dto: CreateTokenDto) {
    const { token, raw } = await this.tokenService.createForUser(
      req.user.id,
      dto.name,
    );
    // The only time the raw value is ever returned.
    return {
      id: token.id,
      name: token.name,
      token: raw,
      createdAt: token.createdAt,
    };
  }

  @Delete(':tokenId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @Req() req: AuthenticatedRequest,
    @Param('tokenId') tokenId: string,
  ) {
    const revoked = await this.tokenService.revokeForUser(req.user.id, tokenId);
    if (!revoked) {
      throw new NotFoundException('Token not found, or already revoked');
    }
  }
}
