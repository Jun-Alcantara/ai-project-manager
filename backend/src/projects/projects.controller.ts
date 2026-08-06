import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request } from 'express';
import { ProjectsService } from './projects.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { SetProjectRepositoriesDto } from './dto/set-project-repositories.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireModule } from '../roles/require-module.decorator';

interface AuthenticatedRequest extends Request {
  user: { id: string; email: string };
}

/**
 * Only the routes that change a project are behind General Settings. Reading
 * one is how every other module renders its header, so it stays open to any
 * member — `findOne` already refuses non-members.
 */
@Controller('api/projects')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Get()
  findAll(@Req() req: AuthenticatedRequest) {
    return this.projectsService.findAllByUser(req.user.id);
  }

  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.projectsService.findOne(id, req.user.id);
  }

  @Post()
  create(@Body() dto: CreateProjectDto, @Req() req: AuthenticatedRequest) {
    return this.projectsService.create(dto, req.user.id);
  }

  @RequireModule('general_settings')
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateProjectDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.projectsService.update(id, dto, req.user.id);
  }

  @RequireModule('general_settings')
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.projectsService.remove(id, req.user.id);
  }

  @Get(':id/repositories')
  getRepositories(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.projectsService.getRepositories(id, req.user.id);
  }

  @RequireModule('general_settings')
  @Put(':id/repositories')
  setRepositories(
    @Param('id') id: string,
    @Body() dto: SetProjectRepositoriesDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.projectsService.setRepositories(id, dto, req.user.id);
  }

  @RequireModule('general_settings')
  @Delete(':id/repositories')
  @HttpCode(HttpStatus.NO_CONTENT)
  clearRepositories(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.projectsService.clearRepositories(id, req.user.id);
  }
}
