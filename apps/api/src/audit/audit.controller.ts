import { Controller, Get, Query } from '@nestjs/common';
import { IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { CurrentUser, AuthUser, RequirePermissions } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';

class AuditQuery {
  @IsOptional() @IsString() action?: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) offset?: number;
}

@Controller('audit-logs')
export class AuditController {
  constructor(private prisma: PrismaService) {}

  @Get() @RequirePermissions('audit:read')
  async list(@CurrentUser() me: AuthUser, @Query() q: AuditQuery) {
    // Branch isolation: non-head-office users only see events tagged with one of their own branches.
    let branchFilter: string | { in: string[] } | undefined = q.branchId;
    if (!me.allBranches) {
      if (q.branchId && !me.branchIds.includes(q.branchId)) return [];
      branchFilter = q.branchId ?? { in: me.branchIds };
    }
    const rows = await this.prisma.auditLog.findMany({
      where: { companyId: me.companyId, action: q.action, userId: q.userId, branchId: branchFilter },
      orderBy: { id: 'desc' }, take: q.limit ?? 50, skip: q.offset ?? 0,
    });
    return rows.map((r) => ({ ...r, id: r.id.toString() }));
  }
}
