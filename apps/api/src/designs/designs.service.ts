import { BadRequestException, ConflictException, Injectable, NotFoundException, UnsupportedMediaTypeException } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators';
import { requireBranchAccess } from '../common/access';
import { UploadDesignDto } from './designs.dto';
import { FileStorage, sniffImage } from './storage';

type Meta = { ipAddress: string | null; userAgent: string | null };
const MAX_PER_CUSTOMER = 50;
const select = { id: true, customerId: true, garmentType: true, title: true, notes: true, mimeType: true, sizeBytes: true, createdAt: true } as const;

@Injectable()
export class DesignsService {
  constructor(private prisma: PrismaService, private audit: AuditService, private storage: FileStorage) {}

  private async customerOf(me: AuthUser, id: string) {
    requireBranchAccess(me);
    const c = await this.prisma.customer.findFirst({ where: { id, companyId: me.companyId }, select: { id: true, isActive: true } });
    if (!c) throw new NotFoundException('Customer not found');
    return c;
  }

  async upload(me: AuthUser, customerId: string, file: Express.Multer.File | undefined, dto: UploadDesignDto, meta: Meta) {
    const customer = await this.customerOf(me, customerId);
    if (!customer.isActive) throw new ConflictException('Customer is inactive');
    if (!file?.buffer?.length) throw new BadRequestException('An image file is required (field name "file")');
    const type = sniffImage(file.buffer);
    if (!type) throw new UnsupportedMediaTypeException('Only JPEG, PNG or WebP images are accepted');
    if ((await this.prisma.customerDesign.count({ where: { customerId } })) >= MAX_PER_CUSTOMER) throw new BadRequestException(`At most ${MAX_PER_CUSTOMER} designs per customer`);
    const key = await this.storage.save(file.buffer, type.ext);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const d = await tx.customerDesign.create({
          data: { companyId: me.companyId, customerId, garmentType: dto.garmentType, title: dto.title, notes: dto.notes, fileKey: key, mimeType: type.mime, sizeBytes: file.buffer.length, sha256: createHash('sha256').update(file.buffer).digest('hex'), uploadedBy: me.id },
          select,
        });
        await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'design.uploaded', entity: 'customer_design', entityId: d.id, metadata: { customerId, sizeBytes: d.sizeBytes }, ...meta }, tx);
        return d;
      });
    } catch (e) { await this.storage.remove(key); throw e; } // never leave an orphan file behind a failed insert
  }

  async list(me: AuthUser, customerId: string) {
    await this.customerOf(me, customerId);
    return this.prisma.customerDesign.findMany({ where: { customerId }, select, orderBy: { createdAt: 'desc' } });
  }

  private async owned(me: AuthUser, id: string) {
    requireBranchAccess(me);
    const d = await this.prisma.customerDesign.findFirst({ where: { id, companyId: me.companyId } });
    if (!d) throw new NotFoundException('Design not found');
    return d;
  }
  async file(me: AuthUser, id: string) {
    const d = await this.owned(me, id);
    return { mime: d.mimeType, data: await this.storage.read(d.fileKey) };
  }
  async remove(me: AuthUser, id: string, meta: Meta) {
    const d = await this.owned(me, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.customerDesign.delete({ where: { id } });
      await this.audit.log({ companyId: me.companyId, userId: me.id, action: 'design.deleted', entity: 'customer_design', entityId: id, metadata: { customerId: d.customerId }, ...meta }, tx);
    });
    await this.storage.remove(d.fileKey);
  }
}
