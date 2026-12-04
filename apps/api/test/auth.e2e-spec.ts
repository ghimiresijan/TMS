import { API, PW, TestCtx, auth, createApp, createUserAs, login, resetDb, setupCompany } from './helpers';

describe('Auth, sessions and company setup (e2e, real PostgreSQL)', () => {
  let t: TestCtx;
  beforeAll(async () => { t = await createApp(); });
  afterAll(async () => { await t.app.close(); });
  beforeEach(async () => { await resetDb(t.prisma); t.mail.tokens = {}; });

  describe('company setup', () => {
    it('rejects a missing/wrong setup token', async () => {
      const r = await t.http().post(`${API}/company/setup`).set('x-setup-token', 'nope')
        .send({ company: { name: 'X Co' }, admin: { email: 'a@b.com', fullName: 'Admin', password: PW } });
      expect(r.status).toBe(403);
      expect(await t.prisma.company.count()).toBe(0);
    });
    it('rejects a weak admin password', async () => {
      const r = await t.http().post(`${API}/company/setup`).set('x-setup-token', 'setup-token-for-tests')
        .send({ company: { name: 'X Co' }, admin: { email: 'a@b.com', fullName: 'Admin', password: 'weak' } });
      expect(r.status).toBe(400);
    });
    it('creates company, roles, permissions and a Super Admin; only once', async () => {
      const r = await setupCompany(t);
      expect(r.status).toBe(201);
      expect(await t.prisma.role.count()).toBe(11);
      const u = await t.prisma.user.findUniqueOrThrow({ where: { id: r.body.adminUserId }, include: { roles: { include: { role: true } } } });
      expect(u.roles[0].role.code).toBe('SUPER_ADMIN');
      expect(u.passwordHash).toContain('$argon2id$');
      expect((await setupCompany(t, 'second@tailor.test')).status).toBe(409);
      expect(await t.prisma.company.count()).toBe(1);
    });
    it('concurrent setup attempts create exactly one company', async () => {
      const results = await Promise.all([1, 2, 3, 4].map((i) => setupCompany(t, `o${i}@tailor.test`)));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await t.prisma.company.count()).toBe(1);
      expect(await t.prisma.user.count()).toBe(1);
    });
  });

  describe('login', () => {
    beforeEach(async () => { await setupCompany(t); });
    it('logs in and returns tokens; /auth/me works; no password hash leaks', async () => {
      const l = await login(t, 'owner@tailor.test');
      expect(l.status).toBe(200);
      const me = await t.http().get(`${API}/auth/me`).set(auth(l.access));
      expect(me.status).toBe(200);
      expect(me.body.roles).toEqual(['SUPER_ADMIN']);
      expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|argon2/);
    });
    it('email is case-insensitive', async () => expect((await login(t, 'OWNER@Tailor.Test')).status).toBe(200));
    it('wrong password and unknown user return the same generic error', async () => {
      const a = await login(t, 'owner@tailor.test', 'WrongPassw0rd!');
      const b = await login(t, 'ghost@tailor.test');
      expect(a.status).toBe(401); expect(b.status).toBe(401);
      expect(a.body.message).toBe(b.body.message);
      expect(a.body).toMatchObject({ statusCode: 401, error: 'Unauthorized' });
    });
    it('locks the account after 5 failures, even for the correct password', async () => {
      for (let i = 0; i < 5; i++) await login(t, 'owner@tailor.test', 'WrongPassw0rd!');
      const r = await login(t, 'owner@tailor.test');
      expect(r.status).toBe(401);
      expect(r.body.message).toMatch(/locked/i);
    });
    it('a successful login resets the failure counter', async () => {
      for (let i = 0; i < 3; i++) await login(t, 'owner@tailor.test', 'WrongPassw0rd!');
      expect((await login(t, 'owner@tailor.test')).status).toBe(200);
      for (let i = 0; i < 3; i++) await login(t, 'owner@tailor.test', 'WrongPassw0rd!');
      expect((await login(t, 'owner@tailor.test')).status).toBe(200);
    });
    it('protected routes reject missing and tampered tokens', async () => {
      expect((await t.http().get(`${API}/auth/me`)).status).toBe(401);
      const l = await login(t, 'owner@tailor.test');
      expect((await t.http().get(`${API}/auth/me`).set(auth(l.access + 'x'))).status).toBe(401);
      expect((await t.http().get(`${API}/users`).set('Authorization', 'Basic abc')).status).toBe(401);
    });
    it('records login and failed-login audit events', async () => {
      await login(t, 'owner@tailor.test', 'WrongPassw0rd!');
      await login(t, 'owner@tailor.test');
      const actions = (await t.prisma.auditLog.findMany()).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(['auth.login_failed', 'auth.login', 'company.setup']));
    });
  });

  describe('sessions', () => {
    beforeEach(async () => { await setupCompany(t); });
    it('logout invalidates the access token immediately', async () => {
      const l = await login(t, 'owner@tailor.test');
      expect((await t.http().post(`${API}/auth/logout`).set(auth(l.access))).status).toBe(204);
      expect((await t.http().get(`${API}/auth/me`).set(auth(l.access))).status).toBe(401);
      expect((await t.http().post(`${API}/auth/refresh`).send({ refreshToken: l.refresh })).status).toBe(401);
    });
    it('refresh rotates the token; replaying the old one revokes every session', async () => {
      const l = await login(t, 'owner@tailor.test');
      const r1 = await t.http().post(`${API}/auth/refresh`).send({ refreshToken: l.refresh });
      expect(r1.status).toBe(200);
      expect(r1.body.refreshToken).not.toBe(l.refresh);
      expect((await t.http().get(`${API}/auth/me`).set(auth(r1.body.accessToken))).status).toBe(200);
      const replay = await t.http().post(`${API}/auth/refresh`).send({ refreshToken: l.refresh });
      expect(replay.status).toBe(401);
      expect((await t.http().get(`${API}/auth/me`).set(auth(r1.body.accessToken))).status).toBe(401);
      expect((await t.http().post(`${API}/auth/refresh`).send({ refreshToken: r1.body.refreshToken })).status).toBe(401);
    });
    it('concurrent refreshes with the same token: at most one succeeds', async () => {
      const l = await login(t, 'owner@tailor.test');
      const rs = await Promise.all([1, 2, 3].map(() => t.http().post(`${API}/auth/refresh`).send({ refreshToken: l.refresh })));
      expect(rs.filter((r) => r.status === 200).length).toBe(1);
    });
    it('expired sessions are rejected', async () => {
      const l = await login(t, 'owner@tailor.test');
      await t.prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await t.http().get(`${API}/auth/me`).set(auth(l.access))).status).toBe(401);
      expect((await t.http().post(`${API}/auth/refresh`).send({ refreshToken: l.refresh })).status).toBe(401);
    });
    it('stores only a hash of the refresh token', async () => {
      const l = await login(t, 'owner@tailor.test');
      const rt = await t.prisma.refreshToken.findFirstOrThrow();
      expect(rt.tokenHash).not.toBe(l.refresh);
      expect(rt.tokenHash).toHaveLength(64);
    });
    it('change-password: needs current password, enforces policy, keeps current session, revokes others', async () => {
      const a = await login(t, 'owner@tailor.test');
      const b = await login(t, 'owner@tailor.test');
      const bad = await t.http().post(`${API}/auth/change-password`).set(auth(a.access)).send({ currentPassword: 'nope', newPassword: 'NewStr0ngPass1' });
      expect(bad.status).toBe(401);
      const weak = await t.http().post(`${API}/auth/change-password`).set(auth(a.access)).send({ currentPassword: PW, newPassword: 'weak' });
      expect(weak.status).toBe(400);
      const ok = await t.http().post(`${API}/auth/change-password`).set(auth(a.access)).send({ currentPassword: PW, newPassword: 'NewStr0ngPass1' });
      expect(ok.status).toBe(204);
      expect((await t.http().get(`${API}/auth/me`).set(auth(a.access))).status).toBe(200);
      expect((await t.http().get(`${API}/auth/me`).set(auth(b.access))).status).toBe(401);
      expect((await login(t, 'owner@tailor.test')).status).toBe(401);
      expect((await login(t, 'owner@tailor.test', 'NewStr0ngPass1')).status).toBe(200);
    });
  });

  describe('password reset', () => {
    beforeEach(async () => { await setupCompany(t); });
    it('same response for known and unknown emails; no token in response', async () => {
      const a = await t.http().post(`${API}/auth/forgot-password`).send({ email: 'owner@tailor.test' });
      const b = await t.http().post(`${API}/auth/forgot-password`).send({ email: 'ghost@tailor.test' });
      expect(a.status).toBe(202); expect(b.status).toBe(202);
      expect(a.body).toEqual(b.body);
      expect(JSON.stringify(a.body)).not.toMatch(/token/i);
      expect(t.mail.tokens['owner@tailor.test']).toBeDefined();
      expect(t.mail.tokens['ghost@tailor.test']).toBeUndefined();
    });
    it('token resets the password once, revokes sessions and clears lockout', async () => {
      const old = await login(t, 'owner@tailor.test');
      for (let i = 0; i < 5; i++) await login(t, 'owner@tailor.test', 'WrongPassw0rd!');
      await t.http().post(`${API}/auth/forgot-password`).send({ email: 'owner@tailor.test' });
      const token = t.mail.tokens['owner@tailor.test'];
      expect((await t.http().post(`${API}/auth/reset-password`).send({ token, newPassword: 'weak' })).status).toBe(400);
      expect((await t.http().post(`${API}/auth/reset-password`).send({ token, newPassword: 'BrandNewPassw0rd' })).status).toBe(204);
      expect((await t.http().post(`${API}/auth/reset-password`).send({ token, newPassword: 'AnotherPassw0rd1' })).status).toBe(401);
      expect((await t.http().get(`${API}/auth/me`).set(auth(old.access))).status).toBe(401);
      expect((await login(t, 'owner@tailor.test', 'BrandNewPassw0rd')).status).toBe(200);
    });
    it('requesting a new token invalidates the previous one; expired tokens fail', async () => {
      await t.http().post(`${API}/auth/forgot-password`).send({ email: 'owner@tailor.test' });
      const first = t.mail.tokens['owner@tailor.test'];
      await t.http().post(`${API}/auth/forgot-password`).send({ email: 'owner@tailor.test' });
      expect((await t.http().post(`${API}/auth/reset-password`).send({ token: first, newPassword: 'BrandNewPassw0rd' })).status).toBe(401);
      const second = t.mail.tokens['owner@tailor.test'];
      await t.prisma.passwordResetToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await t.http().post(`${API}/auth/reset-password`).send({ token: second, newPassword: 'BrandNewPassw0rd' })).status).toBe(401);
    });
    it('concurrent use of one reset token succeeds only once', async () => {
      await t.http().post(`${API}/auth/forgot-password`).send({ email: 'owner@tailor.test' });
      const token = t.mail.tokens['owner@tailor.test'];
      const rs = await Promise.all([1, 2, 3].map((i) => t.http().post(`${API}/auth/reset-password`).send({ token, newPassword: `BrandNewPassw0rd${i}` })));
      expect(rs.filter((r) => r.status === 204)).toHaveLength(1);
    });
  });

  describe('RBAC, user management and audit', () => {
    let owner: string;
    beforeEach(async () => { await setupCompany(t); owner = (await login(t, 'owner@tailor.test')).access; });

    it('Cashier cannot list/create users; Branch Manager can read but not create', async () => {
      await createUserAs(t, owner, 'cashier@tailor.test', ['CASHIER']);
      await createUserAs(t, owner, 'bm@tailor.test', ['BRANCH_MANAGER']);
      const c = (await login(t, 'cashier@tailor.test')).access;
      const bm = (await login(t, 'bm@tailor.test')).access;
      expect((await t.http().get(`${API}/users`).set(auth(c))).status).toBe(403);
      expect((await t.http().get(`${API}/audit-logs`).set(auth(c))).status).toBe(403);
      expect((await t.http().get(`${API}/company`).set(auth(c))).status).toBe(403);
      expect((await t.http().get(`${API}/users`).set(auth(bm))).status).toBe(200);
      expect((await createUserAs(t, bm, 'x@tailor.test', ['TAILOR'])).status).toBe(403);
    });
    it('creating users: duplicate email 409, invalid role 400, weak password 400, response has no hash', async () => {
      const ok = await createUserAs(t, owner, 'tailor1@tailor.test', ['TAILOR']);
      expect(ok.status).toBe(201);
      expect(JSON.stringify(ok.body)).not.toMatch(/passwordHash|argon2/);
      expect((await createUserAs(t, owner, 'TAILOR1@tailor.test', ['TAILOR'])).status).toBe(409);
      expect((await createUserAs(t, owner, 'a@tailor.test', ['NOT_A_ROLE'])).status).toBe(400);
      const weak = await t.http().post(`${API}/users`).set(auth(owner)).send({ email: 'w@tailor.test', fullName: 'Weak', password: 'weak', roleCodes: ['TAILOR'] });
      expect(weak.status).toBe(400);
    });
    it('Head Office Admin cannot create/modify Super Admins or escalate to that role', async () => {
      await createUserAs(t, owner, 'ho@tailor.test', ['HEAD_OFFICE_ADMIN']);
      const ho = (await login(t, 'ho@tailor.test')).access;
      expect((await createUserAs(t, ho, 'sa2@tailor.test', ['SUPER_ADMIN'])).status).toBe(403);
      const ownerId = (await t.prisma.user.findUniqueOrThrow({ where: { email: 'owner@tailor.test' } })).id;
      expect((await t.http().patch(`${API}/users/${ownerId}`).set(auth(ho)).send({ fullName: 'Hacked' })).status).toBe(403);
      expect((await t.http().post(`${API}/users/${ownerId}/deactivate`).set(auth(ho))).status).toBe(403);
      const hoId = (await t.prisma.user.findUniqueOrThrow({ where: { email: 'ho@tailor.test' } })).id;
      const self = await t.http().put(`${API}/users/${hoId}/roles`).set(auth(ho)).send({ roleCodes: ['SUPER_ADMIN'] });
      expect(self.status).toBe(403);
    });
    it('role change takes effect immediately by forcing re-login', async () => {
      const created = await createUserAs(t, owner, 'staff@tailor.test', ['SALES_STAFF']);
      const staff = (await login(t, 'staff@tailor.test')).access;
      expect((await t.http().get(`${API}/users`).set(auth(staff))).status).toBe(403);
      const r = await t.http().put(`${API}/users/${created.body.id}/roles`).set(auth(owner)).send({ roleCodes: ['BRANCH_MANAGER'] });
      expect(r.status).toBe(200);
      expect((await t.http().get(`${API}/users`).set(auth(staff))).status).toBe(401);
      const staff2 = (await login(t, 'staff@tailor.test')).access;
      expect((await t.http().get(`${API}/users`).set(auth(staff2))).status).toBe(200);
    });
    it('deactivation blocks login and kills active sessions; reactivation restores access', async () => {
      const created = await createUserAs(t, owner, 'staff@tailor.test', ['TAILOR']);
      const s = await login(t, 'staff@tailor.test');
      expect((await t.http().post(`${API}/users/${created.body.id}/deactivate`).set(auth(owner))).status).toBe(200);
      expect((await t.http().get(`${API}/auth/me`).set(auth(s.access))).status).toBe(401);
      expect((await login(t, 'staff@tailor.test')).status).toBe(401);
      await t.http().post(`${API}/users/${created.body.id}/activate`).set(auth(owner));
      expect((await login(t, 'staff@tailor.test')).status).toBe(200);
    });
    it('protects against self-deactivation and removing the last Super Admin', async () => {
      const ownerId = (await t.prisma.user.findUniqueOrThrow({ where: { email: 'owner@tailor.test' } })).id;
      expect((await t.http().post(`${API}/users/${ownerId}/deactivate`).set(auth(owner))).status).toBe(400);
      const demote = await t.http().put(`${API}/users/${ownerId}/roles`).set(auth(owner)).send({ roleCodes: ['HEAD_OFFICE_ADMIN'] });
      expect(demote.status).toBe(409);
      const sa2 = await createUserAs(t, owner, 'sa2@tailor.test', ['SUPER_ADMIN']);
      expect(sa2.status).toBe(201);
      const sa2Token = (await login(t, 'sa2@tailor.test')).access;
      expect((await t.http().post(`${API}/users/${ownerId}/deactivate`).set(auth(sa2Token))).status).toBe(200);
      const sa2Id = sa2.body.id;
      expect((await t.http().put(`${API}/users/${sa2Id}/roles`).set(auth(sa2Token)).send({ roleCodes: ['CASHIER'] })).status).toBe(409);
    });
    it('validates input: unknown fields and malformed ids are rejected', async () => {
      const extra = await t.http().post(`${API}/users`).set(auth(owner)).send({ email: 'e@tailor.test', fullName: 'E E', password: PW, roleCodes: ['TAILOR'], isActive: false, companyId: 'x' });
      expect(extra.status).toBe(400);
      expect((await t.http().get(`${API}/users/not-a-uuid`).set(auth(owner))).status).toBe(400);
      expect((await t.http().get(`${API}/users/00000000-0000-4000-8000-000000000000`).set(auth(owner))).status).toBe(404);
      expect((await t.http().get(`${API}/users?limit=9999`).set(auth(owner))).status).toBe(400);
    });
    it('users of another company are invisible (tenant isolation)', async () => {
      const other = await t.prisma.company.create({ data: { name: 'Other Co' } });
      const role = await t.prisma.role.findUniqueOrThrow({ where: { code: 'TAILOR' } });
      const foreign = await t.prisma.user.create({ data: { companyId: other.id, email: 'f@other.test', fullName: 'Foreign', passwordHash: 'x', roles: { create: { roleId: role.id } } } });
      expect((await t.http().get(`${API}/users/${foreign.id}`).set(auth(owner))).status).toBe(404);
      expect((await t.http().post(`${API}/users/${foreign.id}/deactivate`).set(auth(owner))).status).toBe(404);
      const list = await t.http().get(`${API}/users`).set(auth(owner));
      expect(list.body.items.map((u: { email: string }) => u.email)).not.toContain('f@other.test');
    });
    it('company profile can be read and updated; changes are audited; invalid data rejected', async () => {
      expect((await t.http().get(`${API}/company`).set(auth(owner))).body.currency).toBe('NPR');
      const up = await t.http().patch(`${API}/company`).set(auth(owner)).send({ name: 'Renamed Tailors', panNumber: '123456789', fiscalYearStartMonthBs: 4 });
      expect(up.status).toBe(200);
      expect(up.body.name).toBe('Renamed Tailors');
      expect((await t.http().patch(`${API}/company`).set(auth(owner)).send({ fiscalYearStartMonthBs: 13 })).status).toBe(400);
      expect((await t.http().patch(`${API}/company`).set(auth(owner)).send({ currency: 'USD' })).status).toBe(400);
      const log = await t.http().get(`${API}/audit-logs?action=company.updated`).set(auth(owner));
      expect(log.body).toHaveLength(1);
    });
    it('audit log is append-only at the database level and records admin actions', async () => {
      await createUserAs(t, owner, 'a@tailor.test', ['TAILOR']);
      const log = await t.http().get(`${API}/audit-logs?action=user.created`).set(auth(owner));
      expect(log.status).toBe(200);
      expect(log.body[0]).toMatchObject({ action: 'user.created', entity: 'user' });
      await expect(t.prisma.auditLog.updateMany({ data: { action: 'tampered' } })).rejects.toThrow();
      await expect(t.prisma.auditLog.deleteMany({})).rejects.toThrow();
    });
    it('audit rows are atomic with the change (rolled back together on failure)', async () => {
      await createUserAs(t, owner, 'dup@tailor.test', ['TAILOR']);
      const before = await t.prisma.auditLog.count({ where: { action: 'user.created' } });
      await createUserAs(t, owner, 'dup@tailor.test', ['TAILOR']);
      expect(await t.prisma.auditLog.count({ where: { action: 'user.created' } })).toBe(before);
    });
    it('roles endpoint lists all 11 roles with permissions', async () => {
      const r = await t.http().get(`${API}/roles`).set(auth(owner));
      expect(r.status).toBe(200);
      expect(r.body).toHaveLength(11);
      expect(r.body.find((x: { code: string }) => x.code === 'DELIVERY_STAFF').permissions).toEqual([]);
      expect(r.body.find((x: { code: string }) => x.code === 'CASHIER').permissions).toEqual(['customer:create', 'customer:read']);
    });
  });

  it('health endpoint is public and reports database status', async () => {
    const r = await t.http().get(`${API}/health`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'ok', database: 'up' });
  });
});
