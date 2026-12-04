import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { APP_ENV, AppEnv } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { assertStrongPassword, hashPassword } from '../common/password';
import { SUPER_ADMIN, ensureRbac } from '../rbac/catalog';
import { ensureSystemTemplates } from '../measurements/catalog';
import { SetupCompanyDto, UpdateCompanyDto } from './company.dto';

const SETUP_LOCK = 847_221_001; // pg advisory lock id for first-run setup
type Meta = { ipAddress: string | null; userAgent: string | null };

@Injectable()
export class CompanyService {
  constructor(private prisma: PrismaService, private audit: AuditService, @Inject(APP_ENV) private env: AppEnv) {}

  get(companyId: string) {
    return this.prisma.company.findUniqueOrThrow({ where: { id: companyId } });
  }

  async update(companyId: string, userId: string, dto: UpdateCompanyDto, meta: Meta) {
    const existing = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!existing) throw new NotFoundException('Company not found');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.company.update({ where: { id: companyId }, data: dto });
      await this.audit.log({ companyId, userId, action: 'company.updated', entity: 'company', entityId: companyId, metadata: { fields: Object.keys(dto) }, ...meta }, tx);
      return updated;
    });
  }

  /** First-run bootstrap: creates the company, seeds roles/permissions and the first Super Admin. Runs once. */
  async setup(dto: SetupCompanyDto, token: string | undefined, meta: Meta) {
    const expected = this.env.setupToken;
    if (!expected && this.env.nodeEnv === 'production') throw new ForbiddenException('Setup is disabled: SETUP_TOKEN is not configured');
    if (expected) {
      const a = Buffer.from(token ?? ''), b = Buffer.from(expected);
      if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ForbiddenException('Invalid setup token');
    }
    assertStrongPassword(dto.admin.password);
    const passwordHash = await hashPassword(dto.admin.password);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SETUP_LOCK})`; // serialise concurrent setups
      if ((await tx.company.count()) > 0) throw new ConflictException('Company is already set up');
      await ensureRbac(tx);
      await ensureSystemTemplates(tx);
      const company = await tx.company.create({ data: dto.company });
      const role = await tx.role.findUniqueOrThrow({ where: { code: SUPER_ADMIN } });
      const admin = await tx.user.create({
        data: { companyId: company.id, email: dto.admin.email, fullName: dto.admin.fullName, passwordHash, roles: { create: { roleId: role.id } } },
      });
      await this.audit.log({ companyId: company.id, userId: admin.id, action: 'company.setup', entity: 'company', entityId: company.id, ...meta }, tx);
      return { companyId: company.id, adminUserId: admin.id };
    });
  }
}
