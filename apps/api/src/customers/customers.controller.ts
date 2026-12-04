import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { BranchScoped, CurrentBranch } from '../common/branch-context';
import { AuthUser, CurrentUser, RequirePermissions, clientMeta } from '../common/decorators';
import { AddressDto, CreateCustomerDto, ListCustomersQuery, LoyaltyAdjustDto, UpdateAddressDto, UpdateCustomerDto } from './customers.dto';
import { CustomersService } from './customers.service';

const uuid = () => new ParseUUIDPipe();

@Controller('customers')
export class CustomersController {
  constructor(private svc: CustomersService) {}

  /** The registering branch comes from the verified X-Branch-Id context, never from the request body. */
  @Post() @BranchScoped() @RequirePermissions('customer:create')
  create(@CurrentUser() me: AuthUser, @CurrentBranch() branchId: string, @Body() d: CreateCustomerDto, @Req() r: Request) { return this.svc.create(me, branchId, d, clientMeta(r)); }

  @Get() @RequirePermissions('customer:read') list(@CurrentUser() me: AuthUser, @Query() q: ListCustomersQuery) { return this.svc.list(me, q); }
  @Get(':id') @RequirePermissions('customer:read') get(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string) { return this.svc.get(me, id); }

  @Patch(':id') @RequirePermissions('customer:update')
  update(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Body() d: UpdateCustomerDto, @Req() r: Request) { return this.svc.update(me, id, d, clientMeta(r)); }
  @Post(':id/deactivate') @HttpCode(200) @RequirePermissions('customer:update')
  deactivate(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Req() r: Request) { return this.svc.setActive(me, id, false, clientMeta(r)); }
  @Post(':id/activate') @HttpCode(200) @RequirePermissions('customer:update')
  activate(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Req() r: Request) { return this.svc.setActive(me, id, true, clientMeta(r)); }

  @Post(':id/addresses') @RequirePermissions('customer:update')
  addAddress(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Body() d: AddressDto, @Req() r: Request) { return this.svc.addAddress(me, id, d, clientMeta(r)); }
  @Patch(':id/addresses/:addressId') @RequirePermissions('customer:update')
  updateAddress(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Param('addressId', uuid()) a: string, @Body() d: UpdateAddressDto, @Req() r: Request) { return this.svc.updateAddress(me, id, a, d, clientMeta(r)); }
  @Delete(':id/addresses/:addressId') @HttpCode(204) @RequirePermissions('customer:update')
  async deleteAddress(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Param('addressId', uuid()) a: string, @Req() r: Request) { await this.svc.deleteAddress(me, id, a, clientMeta(r)); }

  @Get(':id/loyalty') @RequirePermissions('customer:read')
  loyalty(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string) { return this.svc.loyaltyHistory(me, id); }
  @Post(':id/loyalty') @HttpCode(200) @RequirePermissions('customer:loyalty_adjust')
  adjust(@CurrentUser() me: AuthUser, @Param('id', uuid()) id: string, @Body() d: LoyaltyAdjustDto, @Req() r: Request) { return this.svc.adjustLoyalty(me, id, d, clientMeta(r)); }
}
