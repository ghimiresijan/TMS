import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const PERMISSIONS_KEY = 'permissions';
/** User must hold ALL listed permissions. */
export const RequirePermissions = (...p: string[]) => SetMetadata(PERMISSIONS_KEY, p);

export interface AuthUser {
  id: string;
  companyId: string;
  email: string;
  fullName: string;
  sessionId: string;
  roles: string[];
  permissions: string[];
  isSuperAdmin: boolean;
  /** True when any role is head-office level: the user may act on every branch of the company. */
  allBranches: boolean;
  /** IDs of ACTIVE branches this user may act on (all active company branches if allBranches). */
  branchIds: string[];
  branches: { id: string; code: string; name: string }[];
}
export type AuthedRequest = Request & { user?: AuthUser; branchId?: string };

export const CurrentUser = createParamDecorator((_d: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().user as AuthUser;
});
export const clientMeta = (req: Request) => ({
  ipAddress: req.ip ?? null,
  userAgent: (req.headers['user-agent'] as string | undefined)?.slice(0, 300) ?? null,
});
