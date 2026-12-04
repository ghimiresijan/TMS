import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { requireBranchAccess } from '../common/access';
import { GARMENTS, TemplateField, validateTemplateFields } from './catalog';
import { CreateProfileDto, CreateTemplateDto, NewVersionDto, UpdateProfileDto } from './measurements.dto';
import { InputValue, ResolvedValue, Unit, convert, escapeHtml, resolveValues } from './values';

type Meta = { ipAddress: string | null; userAgent: string | null };
const MAX_PROFILES_PER_CUSTOMER = 100;
const customerBrief = { select: { id: true, customerCode: true, fullName: true, isActive: true } } as const;

@Injectable()
export class MeasurementsService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  // Templates ---------------------------------------------------------------------------------------------------------
  /** A company template for the garment wins over the built-in one. */
  private async effectiveTemplate(companyId: string, garmentType: string): Promise<TemplateField[]> {
    const t = await this.prisma.measurementTemplate.findFirst({
      where: { garmentType, isActive: true, OR: [{ companyId }, { companyId: null }] },
      orderBy: [{ isSystem: 'asc' }, { createdAt: 'desc' }],
    });
    if (!t) throw new NotFoundException('No measurement template for this garment');
    return t.fields as TemplateField[];
  }

  async listTemplates(me: AuthUser, garmentType?: string) {
    requireBranchAccess(me);
    const rows = await this.prisma.measurementTemplate.findMany({
      where: { isActive: true, garmentType, OR: [{ companyId: me.companyId }, { companyId: null }] },
      orderBy: [{ garmentType: 'asc' }, { isSystem: 'asc' }, { createdAt: 'desc' }],
    });
    // Only the effective template per garment (company override first) is "active" for use.
    const seen = new Set<string>();
    return rows.map((r) => {
      const effective = !seen.has(r.garmentType); seen.add(r.garmentType);
      return { id: r.id, garmentType: r.garmentType, category: GARMENTS[r.garmentType]?.category, name: r.name, fields: r.fields, isSystem: r.isSystem, effective };
    });
  }

  async createTemplate(me: AuthUser, dto: CreateTemplateDto, meta: Meta) {
    let fields: TemplateField[];
    try { fields = validateTemplateFields(dto.fields); } catch (e) { throw new BadRequestException((e as Error).message); }
    return this.prisma.$transaction(async (tx) => {
      const t = await tx.measurementTemplate.create({ data: { companyId: me.companyId, garmentType: dto.garmentType, name: dto.name, fields } });
      await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'measurement.template_created', entity: 'measurement_template', entityId: t.id, metadata: { garmentType: dto.garmentType }, ...meta }, tx);
      return t;
    });
  }

  async deactivateTemplate(me: AuthUser, id: string, meta: Meta) {
    const t = await this.prisma.measurementTemplate.findFirst({ where: { id, companyId: me.companyId } });
    if (!t) throw new NotFoundException('Template not found (built-in templates cannot be changed)');
    await this.prisma.$transaction(async (tx) => {
      await tx.measurementTemplate.update({ where: { id }, data: { isActive: false } });
      await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'measurement.template_deactivated', entity: 'measurement_template', entityId: id, ...meta }, tx);
    });
  }

  // Profiles ----------------------------------------------------------------------------------------------------------
  private async customerOf(me: AuthUser, customerId: string) {
    requireBranchAccess(me);
    const c = await this.prisma.customer.findFirst({ where: { id: customerId, companyId: me.companyId }, select: { id: true, isActive: true } });
    if (!c) throw new NotFoundException('Customer not found');
    return c;
  }
  private async profileOf(me: AuthUser, profileId: string) {
    requireBranchAccess(me);
    const p = await this.prisma.measurementProfile.findFirst({ where: { id: profileId, companyId: me.companyId }, include: { customer: customerBrief } });
    if (!p) throw new NotFoundException('Measurement profile not found');
    return p;
  }

  private shapeVersion(v: { versionNo: number; unit: string; notes: string | null; createdAt: Date; createdBy: string | null; values: { fieldKey: string; label: string; value: Prisma.Decimal; isCustom: boolean }[] }, unitOut?: Unit) {
    const stored = v.unit as Unit;
    const out = unitOut ?? stored;
    return {
      versionNo: v.versionNo, unit: out, storedUnit: stored, converted: out !== stored, notes: v.notes, createdAt: v.createdAt, createdBy: v.createdBy,
      values: v.values.map((x) => ({ key: x.fieldKey, label: x.label, value: convert(Number(x.value), stored, out), isCustom: x.isCustom })),
    };
  }
  private shapeProfile(p: { id: string; garmentType: string; name: string; isDefault: boolean; isActive: boolean; currentVersion: number; createdAt: Date; customer?: { id: string; customerCode: string; fullName: string } }, version?: ReturnType<MeasurementsService['shapeVersion']>) {
    return {
      id: p.id, garmentType: p.garmentType, category: GARMENTS[p.garmentType]?.category, name: p.name, isDefault: p.isDefault, isActive: p.isActive,
      currentVersion: p.currentVersion, createdAt: p.createdAt, customer: p.customer && { id: p.customer.id, customerCode: p.customer.customerCode, fullName: p.customer.fullName }, ...(version ? { version } : {}),
    };
  }

  /** Inserts the next immutable version. `versionNo` must already have been allocated atomically by the caller. */
  private async insertVersion(tx: Prisma.TransactionClient, profileId: string, versionNo: number, unit: Unit, notes: string | undefined, rows: ResolvedValue[], userId: string) {
    return tx.measurementVersion.create({
      data: { profileId, versionNo, unit, notes, createdBy: userId, values: { create: rows.map((r) => ({ fieldKey: r.fieldKey, label: r.label, value: r.value, isCustom: r.isCustom, position: r.position })) } },
      include: { values: { orderBy: { position: 'asc' } } },
    });
  }

  async createProfile(me: AuthUser, customerId: string, dto: CreateProfileDto, meta: Meta) {
    const customer = await this.customerOf(me, customerId);
    if (!customer.isActive) throw new ConflictException('Customer is inactive');
    const template = await this.effectiveTemplate(me.companyId, dto.garmentType);
    const rows = resolveValues(template, dto.unit, dto.values as InputValue[]);
    try {
      return await this.prisma.$transaction(async (tx) => {
        if ((await tx.measurementProfile.count({ where: { customerId } })) >= MAX_PROFILES_PER_CUSTOMER) throw new BadRequestException('Too many measurement profiles for this customer');
        const hasDefault = (await tx.measurementProfile.count({ where: { customerId, garmentType: dto.garmentType, isDefault: true } })) > 0;
        const makeDefault = dto.isDefault === true || !hasDefault;
        if (makeDefault) await tx.measurementProfile.updateMany({ where: { customerId, garmentType: dto.garmentType, isDefault: true }, data: { isDefault: false } });
        const p = await tx.measurementProfile.create({
          data: { companyId: me.companyId, customerId, garmentType: dto.garmentType, name: dto.name, isDefault: makeDefault, currentVersion: 1, createdBy: me.id },
          include: { customer: customerBrief },
        });
        const v = await this.insertVersion(tx, p.id, 1, dto.unit, dto.notes, rows, me.id);
        await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'measurement.profile_created', entity: 'measurement_profile', entityId: p.id, metadata: { customerId, garmentType: dto.garmentType }, ...meta }, tx);
        return this.shapeProfile(p, this.shapeVersion(v));
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Default profile changed concurrently; please retry');
      throw e;
    }
  }

  async listForCustomer(me: AuthUser, customerId: string, opts: { garmentType?: string; unit?: Unit; includeInactive?: boolean }) {
    await this.customerOf(me, customerId);
    const profiles = await this.prisma.measurementProfile.findMany({
      where: { customerId, garmentType: opts.garmentType, ...(opts.includeInactive ? {} : { isActive: true }) },
      include: { customer: customerBrief }, orderBy: [{ garmentType: 'asc' }, { isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    if (!profiles.length) return [];
    const versions = await this.prisma.measurementVersion.findMany({
      where: { OR: profiles.map((p) => ({ profileId: p.id, versionNo: p.currentVersion })) }, include: { values: { orderBy: { position: 'asc' } } },
    });
    const byProfile = new Map(versions.map((v) => [v.profileId, v]));
    return profiles.map((p) => { const v = byProfile.get(p.id); return this.shapeProfile(p, v ? this.shapeVersion(v, opts.unit) : undefined); });
  }

  async getProfile(me: AuthUser, profileId: string, unit?: Unit) {
    const p = await this.profileOf(me, profileId);
    const v = await this.prisma.measurementVersion.findUniqueOrThrow({ where: { profileId_versionNo: { profileId, versionNo: p.currentVersion } }, include: { values: { orderBy: { position: 'asc' } } } });
    return this.shapeProfile(p, this.shapeVersion(v, unit));
  }

  /** Saves a revision as a NEW immutable version. Optimistic concurrency: the edit must be based on the current version. */
  async newVersion(me: AuthUser, profileId: string, dto: NewVersionDto, meta: Meta) {
    const p = await this.profileOf(me, profileId);
    if (!p.isActive) throw new ConflictException('Profile is inactive');
    if (!p.customer.isActive) throw new ConflictException('Customer is inactive');
    const template = await this.effectiveTemplate(me.companyId, p.garmentType);
    const rows = resolveValues(template, dto.unit, dto.values as InputValue[]);
    return this.prisma.$transaction(async (tx) => {
      // Atomic compare-and-swap on the version counter: of two concurrent edits from the same base, only one wins.
      const claimed = await tx.measurementProfile.updateMany({ where: { id: profileId, companyId: me.companyId, currentVersion: dto.baseVersion }, data: { currentVersion: { increment: 1 } } });
      if (claimed.count !== 1) throw new ConflictException({ message: 'This profile was changed by someone else; reload and try again', currentVersion: (await tx.measurementProfile.findUniqueOrThrow({ where: { id: profileId } })).currentVersion });
      const v = await this.insertVersion(tx, profileId, dto.baseVersion + 1, dto.unit, dto.notes, rows, me.id);
      await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'measurement.version_created', entity: 'measurement_profile', entityId: profileId, metadata: { customerId: p.customerId, versionNo: v.versionNo }, ...meta }, tx);
      return this.shapeVersion(v);
    });
  }

  async versions(me: AuthUser, profileId: string, limit = 100) {
    await this.profileOf(me, profileId);
    const vs = await this.prisma.measurementVersion.findMany({ where: { profileId }, orderBy: { versionNo: 'desc' }, take: limit, include: { values: { orderBy: { position: 'asc' } } } });
    return vs.map((v) => this.shapeVersion(v));
  }
  async version(me: AuthUser, profileId: string, versionNo: number, unit?: Unit) {
    await this.profileOf(me, profileId);
    const v = await this.prisma.measurementVersion.findUnique({ where: { profileId_versionNo: { profileId, versionNo } }, include: { values: { orderBy: { position: 'asc' } } } });
    if (!v) throw new NotFoundException('Version not found');
    return this.shapeVersion(v, unit);
  }

  async updateProfile(me: AuthUser, profileId: string, dto: UpdateProfileDto, meta: Meta) {
    const p = await this.profileOf(me, profileId);
    if (dto.isDefault && (dto.isActive === false || !p.isActive)) throw new BadRequestException('An inactive profile cannot be the default');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const data: Prisma.MeasurementProfileUpdateInput = {};
        if (dto.name !== undefined) data.name = dto.name;
        if (dto.isActive !== undefined) { data.isActive = dto.isActive; if (!dto.isActive) data.isDefault = false; }
        if (dto.isDefault === true) {
          await tx.measurementProfile.updateMany({ where: { customerId: p.customerId, garmentType: p.garmentType, isDefault: true, id: { not: profileId } }, data: { isDefault: false } });
          data.isDefault = true;
        } else if (dto.isDefault === false) data.isDefault = false;
        const u = await tx.measurementProfile.update({ where: { id: profileId }, data, include: { customer: customerBrief } });
        await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'measurement.profile_updated', entity: 'measurement_profile', entityId: profileId, metadata: { fields: Object.keys(dto) }, ...meta }, tx);
        return this.shapeProfile(u);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Default profile changed concurrently; please retry');
      throw e;
    }
  }

  // Printing ----------------------------------------------------------------------------------------------------------
  /** Printable A5 sheet. Every dynamic value is HTML-escaped. */
  async printable(me: AuthUser, profileId: string, versionNo?: number, unit?: Unit) {
    const p = await this.profileOf(me, profileId);
    const [v, company] = await Promise.all([
      this.version(me, profileId, versionNo ?? p.currentVersion, unit),
      this.prisma.company.findUniqueOrThrow({ where: { id: me.companyId }, select: { name: true } }),
    ]);
    const label = GARMENTS[p.garmentType]?.label ?? p.garmentType;
    const rows = v.values.map((x) => `<tr><td>${escapeHtml(x.label)}</td><td class="n">${x.value}</td></tr>`).join('');
    const u = v.unit === 'INCH' ? 'in' : 'cm';
    return `<!doctype html><html><head><meta charset="utf-8"><title>Measurements ${escapeHtml(p.customer.customerCode)}</title>
<style>@page{size:A5;margin:12mm}body{font-family:Arial,sans-serif;font-size:13px}h1{font-size:18px;margin:0}table{border-collapse:collapse;width:100%;margin-top:10px}td{border:1px solid #444;padding:5px 8px}.n{text-align:right;width:30%}.meta{margin:4px 0;color:#333}</style></head><body>
<h1>${escapeHtml(company.name)}</h1><div class="meta"><b>${escapeHtml(label)}</b> &mdash; ${escapeHtml(p.name)} (v${v.versionNo})</div>
<div class="meta">Customer: ${escapeHtml(p.customer.fullName)} (${escapeHtml(p.customer.customerCode)})</div>
<div class="meta">Unit: ${u}${v.converted ? ' (converted for display)' : ''} &middot; Saved: ${v.createdAt.toISOString().slice(0, 10)}</div>
<table>${rows}</table>${v.notes ? `<p><b>Notes:</b> ${escapeHtml(v.notes)}</p>` : ''}</body></html>`;
  }
}
