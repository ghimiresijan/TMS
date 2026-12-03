import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { APP_ENV, AppEnv } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { assertStrongPassword, dummyHash, hashPassword, newOpaqueToken, sha256, verifyPassword } from '../common/password';
import { MailPort } from './mail.port';

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const RESET_TTL_MINUTES = 60;
type Meta = { ipAddress: string | null; userAgent: string | null };
const INVALID = 'Invalid email or password';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService, private jwt: JwtService, private audit: AuditService,
    private mail: MailPort, @Inject(APP_ENV) private env: AppEnv,
  ) {}

  private async issueSession(userId: string, meta: Meta) {
    const refreshToken = newOpaqueToken();
    const session = await this.prisma.session.create({
      data: {
        userId, ...meta, refreshTokens: { create: { tokenHash: sha256(refreshToken) } },
        expiresAt: new Date(Date.now() + this.env.refreshTtlDays * 86_400_000),
      },
    });
    return this.tokens(userId, session.id, refreshToken);
  }
  private async tokens(userId: string, sid: string, refreshToken: string) {
    const accessToken = await this.jwt.signAsync({ sub: userId, sid });
    return { accessToken, refreshToken, expiresIn: this.env.accessTtlSeconds, tokenType: 'Bearer' as const };
  }

  async login(email: string, password: string, meta: Meta) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      await verifyPassword(await dummyHash(), password); // equalise timing
      await this.audit.logSafe({ action: 'auth.login_failed', metadata: { reason: 'unknown_user', email }, ...meta });
      throw new UnauthorizedException(INVALID);
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await this.audit.logSafe({ companyId: user.companyId, userId: user.id, action: 'auth.login_blocked_locked', ...meta });
      throw new UnauthorizedException('Account temporarily locked. Try again later.');
    }
    const ok = await verifyPassword(user.passwordHash, password);
    if (!ok || !user.isActive) {
      if (!ok) {
        const failed = user.failedLoginCount + 1;
        const lock = failed >= MAX_FAILED;
        await this.prisma.user.update({
          where: { id: user.id },
          data: { failedLoginCount: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null },
        });
        await this.audit.logSafe({ companyId: user.companyId, userId: user.id, action: lock ? 'auth.account_locked' : 'auth.login_failed', ...meta });
      }
      throw new UnauthorizedException(INVALID);
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
    const result = await this.issueSession(user.id, meta);
    await this.audit.log({ companyId: user.companyId, userId: user.id, action: 'auth.login', ...meta });
    return result;
  }

  /** Rotating refresh tokens with reuse detection: presenting an already-used token means it was
   *  copied somewhere, so every session of that user is revoked. */
  async refresh(refreshToken: string, meta: Meta) {
    const rt = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) }, include: { session: { include: { user: true } } },
    });
    if (!rt) throw new UnauthorizedException('Invalid refresh token');
    const { session } = rt;
    if (rt.usedAt) {
      await this.prisma.session.updateMany({ where: { userId: session.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.logSafe({ companyId: session.user.companyId, userId: session.userId, action: 'auth.refresh_reuse_detected', ...meta });
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (session.revokedAt || session.expiresAt < new Date() || !session.user.isActive) throw new UnauthorizedException('Invalid refresh token');
    const next = newOpaqueToken();
    await this.prisma.$transaction(async (tx) => {
      // Compare-and-swap: of two concurrent refreshes with the same token, only one can mark it used.
      const claimed = await tx.refreshToken.updateMany({ where: { id: rt.id, usedAt: null }, data: { usedAt: new Date() } });
      if (claimed.count !== 1) throw new UnauthorizedException('Invalid refresh token');
      await tx.refreshToken.create({ data: { sessionId: session.id, tokenHash: sha256(next) } });
      await tx.session.update({ where: { id: session.id }, data: { lastUsedAt: new Date() } });
    });
    return this.tokens(session.userId, session.id, next);
  }

  async logout(userId: string, companyId: string, sessionId: string, meta: Meta) {
    await this.prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.log({ companyId, userId, action: 'auth.logout', ...meta });
  }
  async logoutAll(userId: string, companyId: string, meta: Meta) {
    const r = await this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.log({ companyId, userId, action: 'auth.logout_all', metadata: { revoked: r.count }, ...meta });
  }

  async changePassword(userId: string, keepSessionId: string, current: string, next: string, meta: Meta) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await verifyPassword(user.passwordHash, current))) throw new UnauthorizedException('Current password is incorrect');
    assertStrongPassword(next);
    const passwordHash = await hashPassword(next);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash, passwordChangedAt: new Date() } });
      await tx.session.updateMany({ where: { userId, revokedAt: null, id: { not: keepSessionId } }, data: { revokedAt: new Date() } });
      await this.audit.log({ companyId: user.companyId, userId, action: 'auth.password_changed', ...meta }, tx);
    });
  }

  /** Always resolves the same way so callers cannot learn which emails exist. */
  async forgotPassword(email: string, meta: Meta) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) return;
    const token = newOpaqueToken();
    await this.prisma.$transaction([
      this.prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }),
      this.prisma.passwordResetToken.create({
        data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000) },
      }),
    ]);
    await this.audit.logSafe({ companyId: user.companyId, userId: user.id, action: 'auth.password_reset_requested', ...meta });
    await this.mail.sendPasswordReset(user.email, token);
  }

  async resetPassword(token: string, newPassword: string, meta: Meta) {
    assertStrongPassword(newPassword);
    const rec = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!rec || rec.usedAt || rec.expiresAt < new Date()) throw new UnauthorizedException('Reset token is invalid or expired');
    const passwordHash = await hashPassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({ where: { id: rec.id, usedAt: null }, data: { usedAt: new Date() } });
      if (claimed.count !== 1) throw new UnauthorizedException('Reset token is invalid or expired');
      await tx.user.update({
        where: { id: rec.userId },
        data: { passwordHash, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null },
      });
      await tx.session.updateMany({ where: { userId: rec.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ companyId: rec.user.companyId, userId: rec.userId, action: 'auth.password_reset', ...meta }, tx);
    });
  }
}
