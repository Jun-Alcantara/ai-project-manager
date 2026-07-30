import {
  Controller,
  Get,
  Param,
  UseGuards,
  NotFoundException,
  Patch,
  Body,
} from '@nestjs/common';
import { AppService } from './app.service';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { AgentsService } from './ai/agents/agents.service';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly agentsService: AgentsService,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  /**
   * Public. Lets clients that only know the API URL — notably the Claude Code
   * plugin — discover where the web app lives so they can link to it.
   */
  @Get('api/config')
  getConfig() {
    const frontendUrl = (
      process.env.FRONTEND_URL ?? 'http://localhost:3000'
    ).replace(/\/$/, '');
    return { frontendUrl, connectUrl: `${frontendUrl}/connect` };
  }

  @Get('api/agents')
  @UseGuards(JwtAuthGuard)
  async listAgents() {
    return this.agentsService.findAllAdmin();
  }

  @Get('api/agents/:id')
  @UseGuards(JwtAuthGuard)
  async getAgent(@Param('id') id: string) {
    const agent = await this.agentsService.findOne(id);
    if (!agent) {
      throw new NotFoundException(`Agent not found: ${id}`);
    }
    return agent;
  }

  @Patch('api/agents/:id/debug-logging')
  @UseGuards(JwtAuthGuard)
  async toggleDebugLogging(
    @Param('id') id: string,
    @Body('enabled') enabled: boolean,
  ) {
    const agent = await this.agentsService.findOne(id);
    if (!agent) {
      throw new NotFoundException(`Agent not found: ${id}`);
    }
    return this.agentsService.toggleDebugLogging(id, enabled);
  }
}
