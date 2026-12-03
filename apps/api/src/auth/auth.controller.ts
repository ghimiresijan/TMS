import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AuthUser, CurrentUser, Public, clientMeta } from '../common/decorators';
import { AuthService } from './auth.service';
import { ChangePasswordDto, ForgotDto, LoginDto, RefreshDto, ResetDto } from './auth.dto';

const strict = { default: { limit: 10, ttl: 60_000 } };

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public() @Throttle(strict) @Post('login') @HttpCode(200)
  login(@Body() d: LoginDto, @Req() req: Request) { return this.auth.login(d.email, d.password, clientMeta(req)); }

  @Public() @Throttle(strict) @Post('refresh') @HttpCode(200)
  refresh(@Body() d: RefreshDto, @Req() req: Request) { return this.auth.refresh(d.refreshToken, clientMeta(req)); }

  @Post('logout') @HttpCode(204)
  async logout(@CurrentUser() me: AuthUser, @Req() req: Request) { await this.auth.logout(me.id, me.companyId, me.sessionId, clientMeta(req)); }

  @Post('logout-all') @HttpCode(204)
  async logoutAll(@CurrentUser() me: AuthUser, @Req() req: Request) { await this.auth.logoutAll(me.id, me.companyId, clientMeta(req)); }

  @Get('me')
  me(@CurrentUser() me: AuthUser) {
    return { id: me.id, email: me.email, fullName: me.fullName, companyId: me.companyId, roles: me.roles, permissions: me.permissions, allBranches: me.allBranches, branches: me.branches };
  }

  @Post('change-password') @HttpCode(204) @Throttle(strict)
  async change(@CurrentUser() me: AuthUser, @Body() d: ChangePasswordDto, @Req() req: Request) {
    await this.auth.changePassword(me.id, me.sessionId, d.currentPassword, d.newPassword, clientMeta(req));
  }

  @Public() @Throttle(strict) @Post('forgot-password') @HttpCode(202)
  async forgot(@Body() d: ForgotDto, @Req() req: Request) {
    await this.auth.forgotPassword(d.email, clientMeta(req));
    return { message: 'If that email is registered, a reset link has been sent.' };
  }

  @Public() @Throttle(strict) @Post('reset-password') @HttpCode(204)
  async reset(@Body() d: ResetDto, @Req() req: Request) { await this.auth.resetPassword(d.token, d.newPassword, clientMeta(req)); }
}
