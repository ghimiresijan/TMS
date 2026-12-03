import { Body, Controller, Get, Headers, Patch, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AuthUser, CurrentUser, Public, RequirePermissions, clientMeta } from '../common/decorators';
import { SetupCompanyDto, UpdateCompanyDto } from './company.dto';
import { CompanyService } from './company.service';

@Controller('company')
export class CompanyController {
  constructor(private svc: CompanyService) {}

  @Public() @Throttle({ default: { limit: 5, ttl: 60_000 } }) @Post('setup')
  setup(@Body() d: SetupCompanyDto, @Headers('x-setup-token') token: string | undefined, @Req() req: Request) {
    return this.svc.setup(d, token, clientMeta(req));
  }
  @Get() @RequirePermissions('company:read')
  get(@CurrentUser() me: AuthUser) { return this.svc.get(me.companyId); }

  @Patch() @RequirePermissions('company:update')
  update(@CurrentUser() me: AuthUser, @Body() d: UpdateCompanyDto, @Req() req: Request) {
    return this.svc.update(me.companyId, me.id, d, clientMeta(req));
  }
}
