import { SetMetadata } from '@nestjs/common';
import type { ModuleKey } from '../common/modules';

export const REQUIRED_MODULE_KEY = 'requiredModule';

/**
 * Marks a controller or route as belonging to a project module. `ModuleAccessGuard`
 * refuses the request unless the caller's role grants that module.
 *
 * Applied at the controller level unless one route inside it belongs somewhere
 * else — a route-level decorator wins over the controller's.
 */
export const RequireModule = (module: ModuleKey) =>
  SetMetadata(REQUIRED_MODULE_KEY, module);

export const REQUIRE_SUPER_ADMIN_KEY = 'requireSuperAdmin';

/** For role administration itself, which no permission bit can unlock. */
export const RequireSuperAdmin = () =>
  SetMetadata(REQUIRE_SUPER_ADMIN_KEY, true);
