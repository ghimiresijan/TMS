import { Body, Controller, Get, Header, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthUser, CurrentUser, RequirePermissions, clientMeta } from '../common/decorators';
import { CreateProfileDto, CreateTemplateDto, NewVersionDto, PrintQuery, ProfilesQuery, TemplatesQuery, UnitQuery, UpdateProfileDto, VersionsQuery } from './measurements.dto';
import { MeasurementsService } from './measurements.service';

const uuid = () => new ParseUUIDPipe();

@Controller()
export class MeasurementsController {
  constructor(private svc: MeasurementsService) {}

  @Get('measurement-templates') @RequirePermissions('measurement:read')
  templates(@CurrentUser() me: AuthUser, @Query() q: TemplatesQuery) { return this.svc.listTemplates(me, q.garmentType); }
  @Post('measurement-templates') @RequirePermissions('measurement:template_manage')
  createTemplate(@CurrentUser() me: AuthUser, @Body() d: CreateTemplateDto, @Req() r: Request) { return this.svc.createTemplate(me, d, clientMeta(r)); }
  @Post('measurement-templates/:id/deactivate') @HttpCode(204) @RequirePermissions('measurement:template_manage')
  async deactivateTemplate(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Req() r: Request) { await this.svc.deactivateTemplate(me, id, clientMeta(r)); }

  @Post('customers/:customerId/measurements') @RequirePermissions('measurement:write')
  create(@CurrentUser() me: AuthUser, @Param('customerId', uuid()) id: string, @Body() d: CreateProfileDto, @Req() r: Request) { return this.svc.createProfile(me, id, d, clientMeta(r)); }
  @Get('customers/:customerId/measurements') @RequirePermissions('measurement:read')
  list(@CurrentUser() me: AuthUser, @Param('customerId', uuid()) id: string, @Query() q: ProfilesQuery) { return this.svc.listForCustomer(me, id, q); }

  @Get('measurement-profiles/:id') @RequirePermissions('measurement:read')
  get(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Query() q: UnitQuery) { return this.svc.getProfile(me, id, q.unit); }
  @Patch('measurement-profiles/:id') @RequirePermissions('measurement:write')
  update(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Body() d: UpdateProfileDto, @Req() r: Request) { return this.svc.updateProfile(me, id, d, clientMeta(r)); }

  @Put('measurement-profiles/:id/versions') @HttpCode(201) @RequirePermissions('measurement:write')
  newVersion(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Body() d: NewVersionDto, @Req() r: Request) { return this.svc.newVersion(me, id, d, clientMeta(r)); }
  @Get('measurement-profiles/:id/versions') @RequirePermissions('measurement:read')
  versions(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Query() q: VersionsQuery) { return this.svc.versions(me, id, q.limit); }
  @Get('measurement-profiles/:id/versions/:no') @RequirePermissions('measurement:read')
  version(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Param('no', ParseIntPipe) no: number, @Query() q: UnitQuery) { return this.svc.version(me, id, no, q.unit); }

  @Get('measurement-profiles/:id/print') @RequirePermissions('measurement:read')
  @Header('Content-Type', 'text/html; charset=utf-8') @Header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'") @Header('Cache-Control', 'private, no-store')
  print(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Query() q: PrintQuery) {
    return this.svc.printable(me, id, q.version, q.unit);
  }
}
