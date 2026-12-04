import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppConfigModule } from './config/config.module';
import { PrismaModule } from './prisma/prisma.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { CompanyModule } from './company/company.module';
import { UsersModule } from './users/users.module';
import { RolesModule } from './roles/roles.module';
import { BranchesModule } from './branches/branches.module';
import { CustomersModule } from './customers/customers.module';
import { MeasurementsModule } from './measurements/measurements.module';
import { DesignsModule } from './designs/designs.module';
import { RbacBootstrap } from './rbac/rbac.bootstrap';
import { BranchContextGuard } from './common/branch-context';
import { HealthController } from './health/health.controller';
import { AuthGuard, PermissionsGuard } from './common/guards';

@Module({
  imports: [
    AppConfigModule, PrismaModule, AuditModule, AuthModule, CompanyModule, UsersModule, RolesModule, BranchesModule, CustomersModule, MeasurementsModule, DesignsModule,
    // Rate limiting is disabled only under the test runner; per-account lockout still applies there.
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 300 }], skipIf: () => process.env.NODE_ENV === 'test' }),
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: BranchContextGuard },
    RbacBootstrap,
  ],
})
export class AppModule {}
