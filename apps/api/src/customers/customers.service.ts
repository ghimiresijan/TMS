import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { requireBranchAccess } from '../common/access';
import { nextCounter } from '../common/counters';
import { normalizeNepalMobile } from '../common/phone';
import { AddressDto, CreateCustomerDto, ListCustomersQuery, LoyaltyAdjustDto, UpdateAddressDto, UpdateCustomerDto } from './customers.dto';

type Meta = { ipAddress: string | null; userAgent: string | null };
const MAX_ADDRESSES = 10;
export const customerCode = (n: number) => `C-${String(n).padStart(6, '0')}`;

const select = {
  id: true, customerCode: true, fullName: true, mobile: true, whatsapp: true, gender: true, notes: true,
  loyaltyPoints: true, isActive: true, branchId: true, createdAt: true, updatedAt: true,
} satisfies Prisma.CustomerSelect;

@Injectable()
export class CustomersService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  /** Loads a customer of the caller's company or throws 404 (same answer for "other company" and "no such id"). */
  async getOwned(me: AuthUser, id: string, db: Pick<PrismaService, 'customer'> = this.prisma) {
    requireBranchAccess(me);
    const c = await db.customer.findFirst({ where: { id, companyId: me.companyId } });
    if (!c) throw new NotFoundException('Customer not found');
    return c;
  }

  private conflictOnMobile(me: AuthUser, existingId: string): never {
    const canSee = me.isSuperAdmin || me.permissions.includes('customer:read');
    throw new ConflictException({ message: 'A customer with that mobile number already exists', ...(canSee ? { existingCustomerId: existingId } : {}) });
  }

  async create(me: AuthUser, branchId: string, dto: CreateCustomerDto, meta: Meta) {
    requireBranchAccess(me);
    const mobile = normalizeNepalMobile(dto.mobile);
    const whatsapp = dto.whatsapp ? normalizeNepalMobile(dto.whatsapp) : null;
    const dup = await this.prisma.customer.findUnique({ where: { companyId_mobile: { companyId: me.companyId, mobile } }, select: { id: true } });
    if (dup) this.conflictOnMobile(me, dup.id);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const code = customerCode(await nextCounter(tx, me.companyId, 'company', 'customer'));
        const c = await tx.customer.create({
          data: {
            companyId: me.companyId, branchId, customerCode: code, fullName: dto.fullName, mobile, whatsapp,
            gender: dto.gender, notes: dto.notes, createdBy: me.id,
            ...(dto.address ? { addresses: { create: { ...dto.address, isDefault: true } } } : {}),
          },
          select: { ...select, addresses: true },
        });
        await this.audit.log({ companyId: me.companyId, userId: me.id, branchId, action: 'customer.created', entity: 'customer', entityId: c.id, metadata: { customerCode: code }, ...meta }, tx);
        return c;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const again = await this.prisma.customer.findUnique({ where: { companyId_mobile: { companyId: me.companyId, mobile } }, select: { id: true } });
        if (again) this.conflictOnMobile(me, again.id);
        throw new ConflictException('Customer could not be created because of a conflict; please retry');
      }
      throw e;
    }
  }

  async list(me: AuthUser, q: ListCustomersQuery) {
    requireBranchAccess(me);
    const and: Prisma.CustomerWhereInput[] = [{ companyId: me.companyId }];
    if (q.q) {
      const digits = q.q.replace(/\D/g, '');
      and.push({ OR: [
        { fullName: { contains: q.q, mode: 'insensitive' } },
        { customerCode: { contains: q.q, mode: 'insensitive' } },
        ...(digits.length >= 3 ? [{ mobile: { contains: digits } }] : []),
      ] });
    }
    if (q.gender) and.push({ gender: q.gender });
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.isActive !== undefined) and.push({ isActive: q.isActive });
    const where = { AND: and };
    const [total, items] = await Promise.all([
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({ where, select, orderBy: [{ fullName: 'asc' }, { id: 'asc' }], take: q.limit ?? 25, skip: q.offset ?? 0 }),
    ]);
    return { total, items };
  }

  async get(me: AuthUser, id: string) {
    await this.getOwned(me, id);
    const [c, activeProfiles, designs] = await Promise.all([
      this.prisma.customer.findUniqueOrThrow({ where: { id }, select: { ...select, addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] } } }),
      this.prisma.measurementProfile.count({ where: { customerId: id, isActive: true } }),
      this.prisma.customerDesign.count({ where: { customerId: id } }),
    ]);
    return { ...c, measurementProfileCount: activeProfiles, designCount: designs };
  }

  async update(me: AuthUser, id: string, dto: UpdateCustomerDto, meta: Meta) {
    await this.getOwned(me, id);
    const data: Prisma.CustomerUpdateInput = {};
    if (dto.fullName !== undefined) data.fullName = dto.fullName;
    if (dto.gender !== undefined) data.gender = dto.gender;
    if (dto.notes !== undefined) data.notes = dto.notes;
    if (dto.whatsapp !== undefined) data.whatsapp = dto.whatsapp === null ? null : normalizeNepalMobile(dto.whatsapp);
    if (dto.mobile !== undefined) data.mobile = normalizeNepalMobile(dto.mobile);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const c = await tx.customer.update({ where: { id }, data, select });
        await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'customer.updated', entity: 'customer', entityId: id, metadata: { fields: Object.keys(dto) }, ...meta }, tx);
        return c;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('A customer with that mobile number already exists');
      throw e;
    }
  }

  async setActive(me: AuthUser, id: string, active: boolean, meta: Meta) {
    await this.getOwned(me, id);
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.customer.update({ where: { id }, data: { isActive: active }, select });
      await this.audit.log({ companyId: me.companyId, userId: me.id, action: active ? 'customer.activated' : 'customer.deactivated', entity: 'customer', entityId: id, ...meta }, tx);
      return c;
    });
  }

  // Addresses ---------------------------------------------------------------------------------------------------------
  async addAddress(me: AuthUser, customerId: string, dto: AddressDto, meta: Meta) {
    await this.getOwned(me, customerId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.customerAddress.count({ where: { customerId } });
        if (existing >= MAX_ADDRESSES) throw new BadRequestException(`A customer can have at most ${MAX_ADDRESSES} addresses`);
        const makeDefault = dto.isDefault === true || existing === 0;
        if (makeDefault) await tx.customerAddress.updateMany({ where: { customerId, isDefault: true }, data: { isDefault: false } });
        const a = await tx.customerAddress.create({ data: { ...dto, customerId, isDefault: makeDefault } });
        await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'customer.address_added', entity: 'customer', entityId: customerId, ...meta }, tx);
        return a;
      });
    } catch (e) { this.rethrowDefaultRace(e); }
  }

  async updateAddress(me: AuthUser, customerId: string, addressId: string, dto: UpdateAddressDto, meta: Meta) {
    await this.getOwned(me, customerId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const a = await tx.customerAddress.findFirst({ where: { id: addressId, customerId } });
        if (!a) throw new NotFoundException('Address not found');
        if (dto.isDefault === false && a.isDefault) throw new BadRequestException('Choose another default address instead of unsetting this one');
        if (dto.isDefault) await tx.customerAddress.updateMany({ where: { customerId, isDefault: true, id: { not: addressId } }, data: { isDefault: false } });
        const u = await tx.customerAddress.update({ where: { id: addressId }, data: dto });
        await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'customer.address_updated', entity: 'customer', entityId: customerId, ...meta }, tx);
        return u;
      });
    } catch (e) { this.rethrowDefaultRace(e); }
  }

  async deleteAddress(me: AuthUser, customerId: string, addressId: string, meta: Meta) {
    await this.getOwned(me, customerId);
    await this.prisma.$transaction(async (tx) => {
      const a = await tx.customerAddress.findFirst({ where: { id: addressId, customerId } });
      if (!a) throw new NotFoundException('Address not found');
      await tx.customerAddress.delete({ where: { id: addressId } });
      if (a.isDefault) { // promote the oldest remaining address so a customer with addresses always has a default
        const next = await tx.customerAddress.findFirst({ where: { customerId }, orderBy: { createdAt: 'asc' } });
        if (next) await tx.customerAddress.update({ where: { id: next.id }, data: { isDefault: true } });
      }
      await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'customer.address_deleted', entity: 'customer', entityId: customerId, ...meta }, tx);
    });
  }
  private rethrowDefaultRace(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Default address changed concurrently; please retry');
    throw e;
  }

  // Loyalty -----------------------------------------------------------------------------------------------------------
  async adjustLoyalty(me: AuthUser, customerId: string, dto: LoyaltyAdjustDto, meta: Meta) {
    const customer = await this.getOwned(me, customerId);
    if (!customer.isActive) throw new ConflictException('Customer is inactive');
    return this.prisma.$transaction(async (tx) => {
      // Conditional atomic update: a redemption can never take the balance below zero, even under concurrency.
      const r = await tx.customer.updateMany({
        where: { id: customerId, companyId: me.companyId, ...(dto.points < 0 ? { loyaltyPoints: { gte: -dto.points } } : {}) },
        data: { loyaltyPoints: { increment: dto.points } },
      });
      if (r.count !== 1) throw new ConflictException('Insufficient loyalty points');
      const { loyaltyPoints } = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { loyaltyPoints: true } });
      const entry = await tx.loyaltyTransaction.create({
        data: { customerId, points: dto.points, balanceAfter: loyaltyPoints, reason: dto.reason, reference: dto.reference, createdBy: me.id },
      });
      await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'customer.loyalty_adjusted', entity: 'customer', entityId: customerId, metadata: { points: dto.points, balanceAfter: loyaltyPoints }, ...meta }, tx);
      return { balance: loyaltyPoints, transaction: entry };
    });
  }

  async loyaltyHistory(me: AuthUser, customerId: string) {
    const c = await this.getOwned(me, customerId);
    const items = await this.prisma.loyaltyTransaction.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' }, take: 200 });
    return { balance: c.loyaltyPoints, items };
  }
}
