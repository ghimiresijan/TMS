import { ForbiddenException } from '@nestjs/common';
import { AuthUser } from './decorators';

/** Customer data is company-wide, but only staff who belong to at least one active branch (or head office) may touch it. */
export function requireBranchAccess(me: AuthUser) {
  if (!me.allBranches && me.branchIds.length === 0) throw new ForbiddenException('You are not assigned to any active branch');
}
