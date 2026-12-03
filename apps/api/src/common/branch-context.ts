import {
  BadRequestException, CanActivate, createParamDecorator, ExecutionContext, ForbiddenException, Injectable, SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isUUID } from 'class-validator';
import type { Prisma } from '@prisma/client';
import { AuthedRequest, AuthUser } from './decorators';

export const BRANCH_SCOPED = 'branchScoped';
/** Marks an endpoint as operating inside ONE branch, chosen via the `X-Branch-Id` header and verified server-side. */
export const BranchScoped = () => SetMetadata(BRANCH_SCOPED, true);
export const CurrentBranch = createParamDecorator((_d: unknown, ctx: ExecutionContext): string =>
  ctx.switchToHttp().getRequest<AuthedRequest>().branchId as string);

@Injectable()
export class BranchContextGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(ctx: ExecutionContext): boolean {
    if (!this.reflector.getAllAndOverride<boolean>(BRANCH_SCOPED, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const user = req.user as AuthUser;
    const raw = req.headers['x-branch-id'];
    let branchId: string | undefined;
    if (raw === undefined) {
      if (user.branchIds.length === 1) branchId = user.branchIds[0]; // single-branch staff need no header
      else if (user.branchIds.length === 0) throw new ForbiddenException('You do not have access to any active branch');
      else throw new BadRequestException('X-Branch-Id header is required');
    } else {
      if (typeof raw !== 'string' || !isUUID(raw)) throw new BadRequestException('X-Branch-Id must be a valid UUID');
      branchId = raw;
    }
    // Same answer for "does not exist", "other company", "inactive" and "not yours": nothing is leaked.
    if (!user.branchIds.includes(branchId)) throw new ForbiddenException('You do not have access to this branch');
    req.branchId = branchId;
    return true;
  }
}

/** Where-clause fragment for users visible to `me`: everyone in the company for head office, otherwise
 *  only people who share at least one of my branches (plus myself). */
export function userScopeWhere(me: AuthUser): Prisma.UserWhereInput {
  if (me.allBranches) return { companyId: me.companyId };
  return { companyId: me.companyId, OR: [{ id: me.id }, { branchAccess: { some: { branchId: { in: me.branchIds } } } }] };
}
/** Where-clause fragment for branches visible to `me` (head office also sees inactive ones). */
export function branchScopeWhere(me: AuthUser): Prisma.BranchWhereInput {
  return me.allBranches ? { companyId: me.companyId } : { companyId: me.companyId, id: { in: me.branchIds } };
}
