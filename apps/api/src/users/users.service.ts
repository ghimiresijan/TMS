import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { assertStrongPassword, hashPassword } from '../common/password';
import { SUPER_ADMIN } from '../rbac/catalog';
import { userScopeWhere } from '../common/branch-context';
import { CreateUserDto, ListUsersQuery, UpdateUserDto } from './users.dto';

type Meta = { ipAddress: string | null; userAgent: string | null };
const userSelect = {
  id: true, email: true, fullName: true, phone: true, isActive: true, lastLoginAt: true, createdAt: true,
  roles: { select: { role: { select: { code: true, name: true } } } },
  branchAccess: { select: { branch: { select: { id: true, code: true, name: true } } } },
} satisfies Prisma.UserSelect;
type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;
/** Branch-limited viewers only see the user's branches that they themselves can see. */
const shape = (u: UserRow, me: AuthUser) => {
  const { branchAccess, ...rest } = u;
  const branches = branchAccess.map((a) => a.branch).filter((b) => me.allBranches || me.branchIds.includes(b.id));
  return { ...rest, roles: u.roles.map((r) => r.role), branches };
};

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  async list(me: AuthUser, q: ListUsersQuery) {
    const and: Prisma.UserWhereInput[] = [userScopeWhere(me)];
    if (q.search) and.push({ OR: [{ fullName: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }] });
    if (q.branchId) and.push({ branchAccess: { some: { branchId: q.branchId } } });
    const where: Prisma.UserWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({ where, select: userSelect, orderBy: { createdAt: 'desc' }, take: q.limit ?? 25, skip: q.offset ?? 0 }),
    ]);
    return { total, items: rows.map((r) => shape(r, me)) };
  }

  async get(me: AuthUser, id: string) {
    const u = await this.prisma.user.findFirst({ where: { AND: [userScopeWhere(me), { id }] }, select: userSelect });
    if (!u) throw new NotFoundException('User not found');
    return shape(u, me);
  }

  private async resolveRoles(codes: string[]) {
    const unique = [...new Set(codes)];
    const roles = await this.prisma.role.findMany({ where: { code: { in: unique } } });
    if (roles.length !== unique.length) throw new BadRequestException('One or more role codes are invalid');
    return roles;
  }
  /** Branches must exist in this company, be active, and be ones the caller may themselves grant. */
  private async resolveBranches(me: AuthUser, ids: string[]) {
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const found = await this.prisma.branch.findMany({ where: { id: { in: unique }, companyId: me.companyId, isActive: true }, select: { id: true } });
    if (found.length !== unique.length) throw new BadRequestException('One or more branches are invalid or inactive');
    if (!me.allBranches && unique.some((id) => !me.branchIds.includes(id))) throw new ForbiddenException('You can only assign branches you have access to');
    return unique;
  }
  private assertCanTouchSuperAdmin(me: AuthUser, involvesSuperAdmin: boolean) {
    if (involvesSuperAdmin && !me.isSuperAdmin) throw new ForbiddenException('Only a Super Admin can manage Super Admin accounts or grant that role');
  }
  /** Prevents locking everyone out: at least one other active Super Admin must remain. */
  private async assertAnotherSuperAdmin(tx: Prisma.TransactionClient, companyId: string, excludeUserId: string) {
    const others = await tx.user.count({ where: { companyId, isActive: true, id: { not: excludeUserId }, roles: { some: { role: { code: SUPER_ADMIN } } } } });
    if (others < 1) throw new ConflictException('At least one other active Super Admin must remain');
  }

  async create(me: AuthUser, dto: CreateUserDto, meta: Meta) {
    assertStrongPassword(dto.password);
    const roles = await this.resolveRoles(dto.roleCodes);
    this.assertCanTouchSuperAdmin(me, roles.some((r) => r.code === SUPER_ADMIN));
    const branchIds = await this.resolveBranches(me, dto.branchIds ?? []);
    const passwordHash = await hashPassword(dto.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const u = await tx.user.create({
          data: {
            companyId: me.companyId, email: dto.email, fullName: dto.fullName, phone: dto.phone, passwordHash,
            roles: { create: roles.map((r) => ({ roleId: r.id })) },
            branchAccess: { create: branchIds.map((branchId) => ({ branchId })) },
          },
          select: userSelect,
        });
        await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'user.created', entity: 'user', entityId: u.id, metadata: { roles: dto.roleCodes, branchIds }, ...meta }, tx);
        return shape(u, me);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('A user with that email already exists');
      throw e;
    }
  }

  async update(me: AuthUser, id: string, dto: UpdateUserDto, meta: Meta) {
    const target = await this.getTarget(me, id);
    this.assertCanTouchSuperAdmin(me, target.isSuper);
    return this.prisma.$transaction(async (tx) => {
      const u = await tx.user.update({ where: { id }, data: dto, select: userSelect });
      await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'user.updated', entity: 'user', entityId: id, metadata: { fields: Object.keys(dto) }, ...meta }, tx);
      return shape(u, me);
    });
  }

  private async getTarget(me: AuthUser, id: string) {
    const u = await this.prisma.user.findFirst({ where: { AND: [userScopeWhere(me), { id }] }, include: { roles: { include: { role: true } }, branchAccess: true } });
    if (!u) throw new NotFoundException('User not found');
    return { user: u, isSuper: u.roles.some((r) => r.role.code === SUPER_ADMIN) };
  }

  async setActive(me: AuthUser, id: string, active: boolean, meta: Meta) {
    if (!active && id === me.id) throw new BadRequestException('You cannot deactivate your own account');
    const target = await this.getTarget(me, id);
    this.assertCanTouchSuperAdmin(me, target.isSuper);
    return this.prisma.$transaction(async (tx) => {
      if (!active && target.isSuper && target.user.isActive) await this.assertAnotherSuperAdmin(tx, me.companyId, id);
      const u = await tx.user.update({ where: { id }, data: { isActive: active }, select: userSelect });
      if (!active) await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ companyId: me.companyId, userId: me.id, action: active ? 'user.activated' : 'user.deactivated', entity: 'user', entityId: id, ...meta }, tx);
      return shape(u, me);
    });
  }

  async setRoles(me: AuthUser, id: string, codes: string[], meta: Meta) {
    const target = await this.getTarget(me, id);
    const roles = await this.resolveRoles(codes);
    const grants = roles.some((r) => r.code === SUPER_ADMIN);
    this.assertCanTouchSuperAdmin(me, grants || target.isSuper);
    return this.prisma.$transaction(async (tx) => {
      if (target.isSuper && !grants && target.user.isActive) await this.assertAnotherSuperAdmin(tx, me.companyId, id);
      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id })) });
      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } }); // force re-login with new privileges
      await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'user.roles_changed', entity: 'user', entityId: id, metadata: { roles: codes }, ...meta }, tx);
      const u = await tx.user.findUniqueOrThrow({ where: { id }, select: userSelect });
      return shape(u, me);
    });
  }

  /** Replaces the caller's share of the user's branch access. Assignments outside the caller's own scope are preserved,
   *  so a branch manager editing "their" branches cannot silently strip another branch's access. */
  async setBranches(me: AuthUser, id: string, requested: string[], meta: Meta) {
    const target = await this.getTarget(me, id);
    this.assertCanTouchSuperAdmin(me, target.isSuper);
    const wanted = await this.resolveBranches(me, requested);
    const current = target.user.branchAccess.map((a) => a.branchId);
    const preserved = me.allBranches ? [] : current.filter((b) => !me.branchIds.includes(b));
    const finalIds = [...new Set([...preserved, ...wanted])];
    return this.prisma.$transaction(async (tx) => {
      await tx.userBranchAccess.deleteMany({ where: { userId: id } });
      await tx.userBranchAccess.createMany({ data: finalIds.map((branchId) => ({ userId: id, branchId })) });
      await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'user.branches_changed', entity: 'user', entityId: id, metadata: { before: current, after: finalIds }, ...meta }, tx);
      const u = await tx.user.findUniqueOrThrow({ where: { id }, select: userSelect });
      return shape(u, me);
    });
  }
}
