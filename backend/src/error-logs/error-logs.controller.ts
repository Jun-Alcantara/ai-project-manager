import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleAccessGuard } from '../roles/module-access.guard';
import { RequireSuperAdmin } from '../roles/require-module.decorator';
import { ErrorLogsService } from './error-logs.service';

/**
 * Super Admin only, at the class level rather than per route: every row here is
 * a stack trace from production, and a stack names internal paths and query
 * shapes that no project member has a reason to read.
 *
 * Not behind `@RequireModule` — this is not one of the per-project modules a
 * role grants, it is account-wide administration, same as `api/roles`.
 */
@Controller('api/admin/error-logs')
@UseGuards(JwtAuthGuard, ModuleAccessGuard)
@RequireSuperAdmin()
export class ErrorLogsController {
  constructor(private readonly errorLogs: ErrorLogsService) {}

  @Get()
  list(
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    return this.errorLogs.list({
      limit: toInt(limit),
      offset: toInt(offset),
      status: toInt(status),
      search,
    });
  }

  /** The full row including the stack — what the list omits. */
  @Get(':id')
  get(@Param('id') id: string) {
    return this.errorLogs.get(id);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async clear(): Promise<void> {
    await this.errorLogs.clear();
  }
}

/** Query strings arrive as strings; anything unparseable means "not supplied". */
function toInt(value?: string): number | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}
