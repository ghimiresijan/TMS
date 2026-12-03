import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ensureRbac } from './catalog';

/** Keeps roles/permissions in the database in sync with the code on every start, so a deploy that adds
 *  permissions never leaves an existing installation without them. Idempotent. */
@Injectable()
export class RbacBootstrap implements OnApplicationBootstrap {
  constructor(private prisma: PrismaService) {}
  async onApplicationBootstrap() { await ensureRbac(this.prisma); }
}
