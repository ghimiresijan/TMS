import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthUser, CurrentUser, RequirePermissions, clientMeta } from '../common/decorators';
import { CreateBranchDto, ListBranchesQuery, UpdateBranchDto } from './branches.dto';
import { BranchesService } from './branches.service';

@Controller('branches')
export class BranchesController {
  constructor(private svc: BranchesService) {}
  @Get('mine') mine(@CurrentUser() me: AuthUser) { return this.svc.mine(me); }
  @Get() @RequirePermissions('branch:read') list(@CurrentUser() me: AuthUser, @Query() q: ListBranchesQuery) { return this.svc.list(me, q); }
  @Get(':id') @RequirePermissions('branch:read') get(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(me, id); }
  @Post() @RequirePermissions('branch:create') create(@CurrentUser() me: AuthUser, @Body() d: CreateBranchDto, @Req() r: Request) { return this.svc.create(me, d, clientMeta(r)); }
  @Patch(':id') @RequirePermissions('branch:update')
  update(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: UpdateBranchDto, @Req() r: Request) { return this.svc.update(me, id, d, clientMeta(r)); }
  @Post(':id/activate') @HttpCode(200) @RequirePermissions('branch:activate')
  activate(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() r: Request) { return this.svc.setActive(me, id, true, clientMeta(r)); }
  @Post(':id/deactivate') @HttpCode(200) @RequirePermissions('branch:activate')
  deactivate(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() r: Request) { return this.svc.setActive(me, id, false, clientMeta(r)); }
}
