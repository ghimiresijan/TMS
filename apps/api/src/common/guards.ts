import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { SUPER_ADMIN } from '../rbac/catalog';
import { AuthedRequest, IS_PUBLIC, PERMISSIONS_KEY } from './decorators';

/** Verifies the JWT, then loads the live session + user + roles from the DB on every request,
 *  so logout, deactivation and role changes take effect immediately. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private jwt: JwtService, private prisma: PrismaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Missing access token');
    let payload: { sub: string; sid: string };
    try {
      payload = await this.jwt.verifyAsync(header.slice(7));
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
    const session = await this.prisma.session.findUnique({
      where: { id: payload.sid },
      include: {
        user: {
          include: {
            roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
            branchAccess: { include: { branch: true } },
          },
        },
      },
    });
    if (!session || session.revokedAt || session.expiresAt < new Date() || session.userId !== payload.sub)
      throw new UnauthorizedException('Session is no longer valid');
    const u = session.user;
    if (!u.isActive) throw new UnauthorizedException('Account is disabled');
    const roles = u.roles.map((r) => r.role.code);
    const permissions = [...new Set(u.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.code)))];
    const allBranches = u.roles.some((r) => r.role.allBranches);
    const branchRows = allBranches
      ? await this.prisma.branch.findMany({ where: { companyId: u.companyId, isActive: true }, orderBy: { code: 'asc' } })
      : u.branchAccess.map((a) => a.branch).filter((b) => b.isActive && b.companyId === u.companyId);
    req.user = {
      id: u.id, companyId: u.companyId, email: u.email, fullName: u.fullName,
      sessionId: session.id, roles, permissions, isSuperAdmin: roles.includes(SUPER_ADMIN),
      allBranches, branchIds: branchRows.map((b) => b.id),
      branches: branchRows.map((b) => ({ id: b.id, code: b.code, name: b.name })),
    };
    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!required?.length) return true;
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
    if (!user) throw new UnauthorizedException();
    if (user.isSuperAdmin || required.every((p) => user.permissions.includes(p))) return true;
    throw new ForbiddenException('You do not have permission to perform this action');
  }
}
