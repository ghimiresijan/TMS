import { Controller, Get, Module } from '@nestjs/common';
import { RequirePermissions } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';

@Controller('roles')
class RolesController {
  constructor(private prisma: PrismaService) {}
  @Get() @RequirePermissions('role:read')
  async list() {
    const roles = await this.prisma.role.findMany({ orderBy: { name: 'asc' }, include: { permissions: { include: { permission: true } } } });
    return roles.map((r) => ({ code: r.code, name: r.name, permissions: r.permissions.map((p) => p.permission.code).sort() }));
  }
}
@Module({ controllers: [RolesController] })
export class RolesModule {}
