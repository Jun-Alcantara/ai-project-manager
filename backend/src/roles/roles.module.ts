import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Role } from '../entities/role.entity';
import { User } from '../entities/user.entity';
import { RolesService } from './roles.service';
import { RolesController } from './roles.controller';
import { ModuleAccessGuard } from './module-access.guard';

/**
 * Global because ModuleAccessGuard is used by controllers across every feature
 * module, and each of them importing RolesModule by hand is noise.
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Role, User])],
  controllers: [RolesController],
  providers: [RolesService, ModuleAccessGuard],
  exports: [RolesService, ModuleAccessGuard],
})
export class RolesModule {}
