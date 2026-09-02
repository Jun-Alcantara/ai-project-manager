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

export const DEFAULT_SUPER_ADMIN_MESSAGE =
  'Only a Super Admin can manage roles and permissions.';

/**
 * For actions no permission bit can unlock — role administration itself, and
 * settings that hand out access to an external system.
 *
 * `reason` replaces the 403 message, so a route outside role administration
 * does not tell the caller it was refused for the wrong thing.
 */
export const RequireSuperAdmin = (reason?: string) =>
  SetMetadata(REQUIRE_SUPER_ADMIN_KEY, reason ?? true);
