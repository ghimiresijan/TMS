import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthUser, CurrentUser, RequirePermissions, clientMeta } from '../common/decorators';
import { CreateUserDto, ListUsersQuery, SetBranchesDto, SetRolesDto, UpdateUserDto } from './users.dto';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(private svc: UsersService) {}
  @Get() @RequirePermissions('user:read') list(@CurrentUser() me: AuthUser, @Query() q: ListUsersQuery) { return this.svc.list(me, q); }
  @Get(':id') @RequirePermissions('user:read') get(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(me, id); }
  @Post() @RequirePermissions('user:create') create(@CurrentUser() me: AuthUser, @Body() d: CreateUserDto, @Req() r: Request) { return this.svc.create(me, d, clientMeta(r)); }
  @Patch(':id') @RequirePermissions('user:update')
  update(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: UpdateUserDto, @Req() r: Request) { return this.svc.update(me, id, d, clientMeta(r)); }
  @Post(':id/deactivate') @HttpCode(200) @RequirePermissions('user:update')
  deactivate(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() r: Request) { return this.svc.setActive(me, id, false, clientMeta(r)); }
  @Post(':id/activate') @HttpCode(200) @RequirePermissions('user:update')
  activate(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() r: Request) { return this.svc.setActive(me, id, true, clientMeta(r)); }
  @Put(':id/roles') @RequirePermissions('user:assign_role')
  setRoles(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: SetRolesDto, @Req() r: Request) { return this.svc.setRoles(me, id, d.roleCodes, clientMeta(r)); }
  @Put(':id/branches') @RequirePermissions('user:assign_branch')
  setBranches(@CurrentUser() me: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() d: SetBranchesDto, @Req() r: Request) { return this.svc.setBranches(me, id, d.branchIds, clientMeta(r)); }
}
