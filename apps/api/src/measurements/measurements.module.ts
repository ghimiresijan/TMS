import { Module, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ensureSystemTemplates } from './catalog';
import { MeasurementsController } from './measurements.controller';
import { MeasurementsService } from './measurements.service';

@Module({ controllers: [MeasurementsController], providers: [MeasurementsService], exports: [MeasurementsService] })
export class MeasurementsModule implements OnApplicationBootstrap {
  constructor(private prisma: PrismaService) {}
  /** Keeps the built-in garment templates in sync on every start (idempotent). */
  async onApplicationBootstrap() { await ensureSystemTemplates(this.prisma); }
}
