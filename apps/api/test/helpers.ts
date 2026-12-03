import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { loadEnv } from '../src/config/env';
import { MailPort } from '../src/auth/mail.port';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProbeModule } from './probe.module';

export const PW = 'Str0ngPassw0rd!';
export class CapturingMail extends MailPort {
  tokens: Record<string, string> = {};
  async sendPasswordReset(email: string, token: string) { this.tokens[email] = token; }
}
export interface TestCtx { app: INestApplication; prisma: PrismaService; mail: CapturingMail; http: () => ReturnType<typeof request>; }

export async function createApp(): Promise<TestCtx> {
  const mail = new CapturingMail();
  const mod = await Test.createTestingModule({ imports: [AppModule, ProbeModule] }).overrideProvider(MailPort).useValue(mail).compile();
  const app = mod.createNestApplication();
  configureApp(app, loadEnv());
  await app.init();
  return { app, prisma: app.get(PrismaService), mail, http: () => request(app.getHttpServer()) };
}
export async function resetDb(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(
    'TRUNCATE audit_logs, user_branch_access, branches, password_reset_tokens, refresh_tokens, sessions, user_roles, role_permissions, users, roles, permissions, companies RESTART IDENTITY CASCADE');
}
export const API = '/api/v1';

export async function setupCompany(t: TestCtx, email = 'owner@tailor.test') {
  return t.http().post(`${API}/company/setup`).set('x-setup-token', 'setup-token-for-tests')
    .send({ company: { name: 'Demo Tailors Pvt Ltd' }, admin: { email, fullName: 'Owner', password: PW } });
}
export async function login(t: TestCtx, email: string, password = PW) {
  const r = await t.http().post(`${API}/auth/login`).send({ email, password });
  return { status: r.status, access: r.body.accessToken as string, refresh: r.body.refreshToken as string, body: r.body };
}
export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
export async function createUserAs(t: TestCtx, adminToken: string, email: string, roleCodes: string[]) {
  return t.http().post(`${API}/users`).set(auth(adminToken)).send({ email, fullName: `User ${email}`, password: PW, roleCodes });
}
