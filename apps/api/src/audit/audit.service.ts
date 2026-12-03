import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditEntry {
  companyId?: string | null; userId?: string | null; branchId?: string | null; action: string;
  entity?: string; entityId?: string; metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null; userAgent?: string | null;
}

@Injectable()
export class AuditService {
  private logger = new Logger('Audit');
  constructor(private prisma: PrismaService) {}

  /** Business-action audit writes must not be silently dropped, so errors propagate.
   *  Pass a transaction client to make the audit row atomic with the change it records. */
  async log(e: AuditEntry, db: Pick<PrismaService, 'auditLog'> = this.prisma) {
    await db.auditLog.create({ data: e });
  }
  /** For best-effort security events (e.g. failed logins) where the request must still complete. */
  async logSafe(e: AuditEntry) {
    try { await this.log(e); } catch (err) { this.logger.error(`Failed to write audit log: ${(err as Error).message}`); }
  }
}
