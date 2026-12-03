import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { branchScopeWhere } from '../common/branch-context';
import { CreateBranchDto, ListBranchesQuery, UpdateBranchDto } from './branches.dto';

type Meta = { ipAddress: string | null; userAgent: string | null };
const select = {
  id: true, code: true, name: true, address: true, phone: true, email: true, isActive: true, createdAt: true, updatedAt: true,
  manager: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.BranchSelect;
const BRANCH_MANAGER_ROLE = 'BRANCH_MANAGER';

@Injectable()
export class BranchesService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  list(me: AuthUser, q: ListBranchesQuery) {
    return this.prisma.branch.findMany({ where: { ...branchScopeWhere(me), isActive: q.isActive }, select, orderBy: { code: 'asc' } });
  }
  /** Active branches the caller may work in (drives the branch selector). Needs no permission beyond login. */
  mine(me: AuthUser) { return me.branches; }

  async get(me: AuthUser, id: string) {
    const b = await this.prisma.branch.findFirst({ where: { AND: [branchScopeWhere(me), { id }] }, select });
    if (!b) throw new NotFoundException('Branch not found'); // same answer for "other company" and "not yours"
    return b;
  }

  /** The manager must be an active user of this company holding the Branch Manager role; they are granted access to the branch. */
  private async assertValidManager(tx: Prisma.TransactionClient, companyId: string, userId: string) {
    const u = await tx.user.findFirst({ where: { id: userId, companyId, isActive: true, roles: { some: { role: { code: BRANCH_MANAGER_ROLE } } } } });
    if (!u) throw new BadRequestException('Manager must be an active user with the Branch Manager role');
  }

  async create(me: AuthUser, dto: CreateBranchDto, meta: Meta) {
    const dupName = await this.prisma.branch.findFirst({ where: { companyId: me.companyId, name: { equals: dto.name, mode: 'insensitive' } } });
    if (dupName) throw new ConflictException('A branch with that code or name already exists');
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.managerUserId) await this.assertValidManager(tx, me.companyId, dto.managerUserId);
        const b = await tx.branch.create({ data: { ...dto, companyId: me.companyId }, select });
        if (dto.managerUserId) await tx.userBranchAccess.create({ data: { userId: dto.managerUserId, branchId: b.id } });
        await this.audit.log({ companyId: me.companyId, userId: me.id, branchId: b.id, action: 'branch.created', entity: 'branch', entityId: b.id, metadata: { code: b.code, name: b.name }, ...meta }, tx);
        return b;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('A branch with that code or name already exists');
      throw e;
    }
  }

  async update(me: AuthUser, id: string, dto: UpdateBranchDto, meta: Meta) {
    await this.get(me, id);
    if (dto.name) {
      const dup = await this.prisma.branch.findFirst({ where: { companyId: me.companyId, id: { not: id }, name: { equals: dto.name, mode: 'insensitive' } } });
      if (dup) throw new ConflictException('A branch with that name already exists');
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.managerUserId) {
          await this.assertValidManager(tx, me.companyId, dto.managerUserId);
          await tx.userBranchAccess.upsert({
            where: { userId_branchId: { userId: dto.managerUserId, branchId: id } }, update: {}, create: { userId: dto.managerUserId, branchId: id },
          });
        }
        const b = await tx.branch.update({ where: { id }, data: dto, select });
        await this.audit.log({ companyId: me.companyId, userId: me.id, branchId: id, action: 'branch.updated', entity: 'branch', entityId: id, metadata: { fields: Object.keys(dto) }, ...meta }, tx);
        return b;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('A branch with that name already exists');
      throw e;
    }
  }

  async setActive(me: AuthUser, id: string, active: boolean, meta: Meta) {
    await this.get(me, id);
    return this.prisma.$transaction(async (tx) => {
      const b = await tx.branch.update({ where: { id }, data: { isActive: active }, select });
      await this.audit.log({ companyId: me.companyId, userId: me.id, branchId: id, action: active ? 'branch.activated' : 'branch.deactivated', entity: 'branch', entityId: id, ...meta }, tx);
      return b;
    });
  }
}
