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
