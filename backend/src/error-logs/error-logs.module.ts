import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ErrorLog } from '../entities/error-log.entity';
import { ErrorLogsController } from './error-logs.controller';
import { ErrorLogsService } from './error-logs.service';

/**
 * Nothing imported for the guards: RolesModule is @Global (so ModuleAccessGuard
 * resolves anywhere) and the JWT strategy is registered process-wide by
 * AuthModule.
 *
 * ErrorLogsService is exported because `main.ts` pulls it out with `app.get()`
 * to hand to AllExceptionsFilter — the filter is constructed by hand, outside
 * DI, so it cannot inject the service itself.
 */
@Module({
  imports: [TypeOrmModule.forFeature([ErrorLog])],
  controllers: [ErrorLogsController],
  providers: [ErrorLogsService],
  exports: [ErrorLogsService],
})
export class ErrorLogsModule {}
