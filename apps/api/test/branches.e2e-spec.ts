import { API, PW, TestCtx, auth, createApp, login, resetDb, setupCompany } from './helpers';
import { hashPassword } from '../src/common/password';

describe('Phase 2: branches and multi-branch security (e2e, real PostgreSQL)', () => {
  let t: TestCtx;
  let companyId: string;
  let owner: string;
  let A: string; // Kathmandu
  let B: string; // Pokhara
  const ids: Record<string, string> = {};

  beforeAll(async () => { t = await createApp(); });
  afterAll(async () => { await t.app.close(); });

  const mkBranch = (token: string, code: string, name: string, extra: object = {}) =>
    t.http().post(`${API}/branches`).set(auth(token)).send({ code, name, ...extra });

  beforeEach(async () => {
    await resetDb(t.prisma);
    const setup = await setupCompany(t);
    companyId = setup.body.companyId;
    owner = (await login(t, 'owner@tailor.test')).access;
    A = (await mkBranch(owner, 'KTM', 'Kathmandu Main')).body.id;
    B = (await mkBranch(owner, 'PKR', 'Pokhara')).body.id;
    const hash = await hashPassword(PW);
    const roles = Object.fromEntries((await t.prisma.role.findMany()).map((r) => [r.code, r.id]));
    const mk = async (key: string, role: string, branchIds: string[]) => {
      const u = await t.prisma.user.create({
        data: {
          companyId, email: `${key.toLowerCase()}@tailor.test`, fullName: key, passwordHash: hash,
          roles: { create: { roleId: roles[role] } }, branchAccess: { create: branchIds.map((branchId) => ({ branchId })) },
        },
      });
      ids[key] = u.id;
    };
    await mk('bmA', 'BRANCH_MANAGER', [A]);
    await mk('bmB', 'BRANCH_MANAGER', [B]);
    await mk('cashA', 'CASHIER', [A]);
    await mk('cashB', 'CASHIER', [B]);
    await mk('cashAB', 'CASHIER', [A, B]);
    await mk('cashNone', 'CASHIER', []);
  });
  const tok = async (key: string) => (await login(t, `${key.toLowerCase()}@tailor.test`)).access;

  describe('branch management', () => {
    it('creates a branch (code upper-cased, audited with its branch id)', async () => {
      const r = await mkBranch(owner, 'lal', 'Lalitpur', { address: 'Pulchowk', phone: '01-555', email: 'lal@tailor.test' });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ code: 'LAL', name: 'Lalitpur', isActive: true });
      const log = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'branch.created', branchId: r.body.id } });
      expect(log.userId).toBeDefined();
    });
    it.each(['a', 'TOO-LONG-CODE1', 'K T', 'KT$', ''])('rejects invalid code %j', async (code) => {
      expect((await mkBranch(owner, code, 'Whatever Name')).status).toBe(400);
    });
    it('rejects duplicate code and duplicate name (case-insensitive) but allows the same code in another company', async () => {
      expect((await mkBranch(owner, 'KTM', 'Another Name')).status).toBe(409);
      expect((await mkBranch(owner, 'NEW', 'kathmandu main')).status).toBe(409);
      const other = await t.prisma.company.create({ data: { name: 'Other Co' } });
      await t.prisma.branch.create({ data: { companyId: other.id, code: 'ZZZ', name: 'Zed' } });
      await t.prisma.branch.create({ data: { companyId: other.id, code: 'KTM', name: 'Kathmandu Main' } }); // no conflict across companies
    });
    it('concurrent creation of the same code produces exactly one branch', async () => {
      const rs = await Promise.all([1, 2, 3, 4].map(() => mkBranch(owner, 'RACE', 'Race Branch')));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 409)).toHaveLength(3);
      expect(await t.prisma.branch.count({ where: { code: 'RACE' } })).toBe(1);
    });
    it('only users with branch:create can create (Branch Manager and Cashier cannot)', async () => {
      expect((await mkBranch(await tok('bmA'), 'NEW', 'New One')).status).toBe(403);
      expect((await mkBranch(await tok('cashA'), 'NEW', 'New One')).status).toBe(403);
    });
    it('code is immutable; name can change but must stay unique', async () => {
      expect((await t.http().patch(`${API}/branches/${A}`).set(auth(owner)).send({ code: 'NEWCODE' })).status).toBe(400);
      expect((await t.http().patch(`${API}/branches/${A}`).set(auth(owner)).send({ name: 'pokhara' })).status).toBe(409);
      const ok = await t.http().patch(`${API}/branches/${A}`).set(auth(owner)).send({ name: 'Kathmandu Flagship', phone: '01-111' });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ code: 'KTM', name: 'Kathmandu Flagship', phone: '01-111' });
    });
    it('manager must be an active Branch Manager of the same company; they are granted access to the branch', async () => {
      // bmB is a Branch Manager with access only to B
      const ok = await t.http().patch(`${API}/branches/${A}`).set(auth(owner)).send({ managerUserId: ids.bmB });
      expect(ok.status).toBe(200);
      expect(ok.body.manager.id).toBe(ids.bmB);
      expect(await t.prisma.userBranchAccess.count({ where: { userId: ids.bmB, branchId: A } })).toBe(1);
      const notMgr = await t.http().patch(`${API}/branches/${A}`).set(auth(owner)).send({ managerUserId: ids.cashA });
      expect(notMgr.status).toBe(400);
      await t.prisma.user.update({ where: { id: ids.bmA }, data: { isActive: false } });
      expect((await t.http().patch(`${API}/branches/${B}`).set(auth(owner)).send({ managerUserId: ids.bmA })).status).toBe(400);
      const other = await t.prisma.company.create({ data: { name: 'Other Co' } });
      const role = await t.prisma.role.findUniqueOrThrow({ where: { code: 'BRANCH_MANAGER' } });
      const foreign = await t.prisma.user.create({ data: { companyId: other.id, email: 'fm@other.test', fullName: 'F', passwordHash: 'x', roles: { create: { roleId: role.id } } } });
      expect((await t.http().patch(`${API}/branches/${B}`).set(auth(owner)).send({ managerUserId: foreign.id })).status).toBe(400);
      expect((await t.http().patch(`${API}/branches/${A}`).set(auth(owner)).send({ managerUserId: null })).body.manager).toBeNull();
    });
    it('a manager can be set at creation time (and gets access)', async () => {
      const r = await mkBranch(owner, 'LAL', 'Lalitpur', { managerUserId: ids.bmB });
      expect(r.status).toBe(201);
      expect(await t.prisma.userBranchAccess.count({ where: { userId: ids.bmB, branchId: r.body.id } })).toBe(1);
      expect((await mkBranch(owner, 'BAD', 'Bad Mgr', { managerUserId: ids.cashA })).status).toBe(400);
      expect(await t.prisma.branch.count({ where: { code: 'BAD' } })).toBe(0); // rolled back
    });
    it('activation requires branch:activate (Branch Manager cannot deactivate)', async () => {
      expect((await t.http().post(`${API}/branches/${A}/deactivate`).set(auth(await tok('bmA')))).status).toBe(403);
      const d = await t.http().post(`${API}/branches/${A}/deactivate`).set(auth(owner));
      expect(d.status).toBe(200);
      expect(d.body.isActive).toBe(false);
      expect((await t.http().post(`${API}/branches/${A}/activate`).set(auth(owner))).body.isActive).toBe(true);
      expect(await t.prisma.auditLog.count({ where: { branchId: A, action: { in: ['branch.deactivated', 'branch.activated'] } } })).toBe(2);
    });
    it('malformed ids are rejected; unknown ids are 404', async () => {
      expect((await t.http().get(`${API}/branches/xyz`).set(auth(owner))).status).toBe(400);
      expect((await t.http().get(`${API}/branches/00000000-0000-4000-8000-000000000000`).set(auth(owner))).status).toBe(404);
    });
  });

  describe('branch data isolation', () => {
    it('head office sees all branches (including inactive); branch staff see only their own', async () => {
      await t.http().post(`${API}/branches/${B}/deactivate`).set(auth(owner));
      const ho = await t.http().get(`${API}/branches`).set(auth(owner));
      expect(ho.body.map((b: { code: string }) => b.code)).toEqual(['KTM', 'PKR']);
      expect((await t.http().get(`${API}/branches?isActive=true`).set(auth(owner))).body).toHaveLength(1);
      const bm = await t.http().get(`${API}/branches`).set(auth(await tok('bmA')));
      expect(bm.body.map((b: { code: string }) => b.code)).toEqual(['KTM']);
    });
    it("a Branch Manager cannot read another branch (404, same as nonexistent)", async () => {
      const bm = await tok('bmA');
      expect((await t.http().get(`${API}/branches/${A}`).set(auth(bm))).status).toBe(200);
      expect((await t.http().get(`${API}/branches/${B}`).set(auth(bm))).status).toBe(404);
    });
    it('even with branch:update, an actor cannot edit or deactivate branches outside their scope', async () => {
      const role = await t.prisma.role.findUniqueOrThrow({ where: { code: 'BRANCH_MANAGER' } });
      const perms = await t.prisma.permission.findMany({ where: { code: { in: ['branch:update', 'branch:activate'] } } });
      await t.prisma.rolePermission.createMany({ data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })) });
      const bm = await tok('bmA');
      expect((await t.http().patch(`${API}/branches/${B}`).set(auth(bm)).send({ name: 'Hijacked' })).status).toBe(404);
      expect((await t.http().post(`${API}/branches/${B}/deactivate`).set(auth(bm))).status).toBe(404);
      expect((await t.http().patch(`${API}/branches/${A}`).set(auth(bm)).send({ name: 'Mine To Rename' })).status).toBe(200);
      expect((await t.prisma.branch.findUniqueOrThrow({ where: { id: B } })).name).toBe('Pokhara');
    });
    it('/branches/mine lists only active branches the user may work in, and reflects changes immediately', async () => {
      const ab = await tok('cashAB');
      const names = async () => (await t.http().get(`${API}/branches/mine`).set(auth(ab))).body.map((b: { code: string }) => b.code);
      expect(await names()).toEqual(expect.arrayContaining(['KTM', 'PKR']));
      await t.http().post(`${API}/branches/${B}/deactivate`).set(auth(owner));
      expect(await names()).toEqual(['KTM']);
      expect((await t.http().get(`${API}/branches/mine`).set(auth(await tok('cashNone')))).body).toEqual([]);
      expect((await t.http().get(`${API}/branches/mine`).set(auth(owner))).body).toHaveLength(1); // head office: all ACTIVE branches
    });
    it('branches of other companies are invisible and unassignable', async () => {
      const other = await t.prisma.company.create({ data: { name: 'Other Co' } });
      const fb = await t.prisma.branch.create({ data: { companyId: other.id, code: 'FOR', name: 'Foreign' } });
      expect((await t.http().get(`${API}/branches/${fb.id}`).set(auth(owner))).status).toBe(404);
      expect((await t.http().patch(`${API}/branches/${fb.id}`).set(auth(owner)).send({ name: 'Mine now' })).status).toBe(404);
      expect((await t.http().get(`${API}/branches`).set(auth(owner))).body.map((b: { code: string }) => b.code)).not.toContain('FOR');
      expect((await t.http().put(`${API}/users/${ids.cashNone}/branches`).set(auth(owner)).send({ branchIds: [fb.id] })).status).toBe(400);
    });
    it('/auth/me reports allBranches and the branch list', async () => {
      const me = await t.http().get(`${API}/auth/me`).set(auth(await tok('cashAB')));
      expect(me.body.allBranches).toBe(false);
      expect(me.body.branches).toHaveLength(2);
      expect((await t.http().get(`${API}/auth/me`).set(auth(owner))).body.allBranches).toBe(true);
    });
    it('only head-office roles are flagged all-branches', async () => {
      const flagged = (await t.prisma.role.findMany({ where: { allBranches: true } })).map((r) => r.code).sort();
      expect(flagged).toEqual(['HEAD_OFFICE_ADMIN', 'SUPER_ADMIN']);
    });
  });

  describe('user branch assignment and visibility', () => {
    it('head office assigns branches; access takes effect immediately on the same token', async () => {
      const c = await tok('cashNone');
      expect((await t.http().get(`${API}/branches/mine`).set(auth(c))).body).toEqual([]);
      const r = await t.http().put(`${API}/users/${ids.cashNone}/branches`).set(auth(owner)).send({ branchIds: [A] });
      expect(r.status).toBe(200);
      expect(r.body.branches.map((b: { code: string }) => b.code)).toEqual(['KTM']);
      expect((await t.http().get(`${API}/branches/mine`).set(auth(c))).body).toHaveLength(1);
      const log = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'user.branches_changed' } });
      expect(log.metadata).toMatchObject({ before: [], after: [A] });
    });
    it('rejects inactive, unknown and duplicate branch ids', async () => {
      await t.http().post(`${API}/branches/${B}/deactivate`).set(auth(owner));
      const put = (branchIds: string[]) => t.http().put(`${API}/users/${ids.cashNone}/branches`).set(auth(owner)).send({ branchIds });
      expect((await put([B])).status).toBe(400);
      expect((await put(['00000000-0000-4000-8000-000000000000'])).status).toBe(400);
      expect((await put([A, A])).status).toBe(400);
      expect((await put(['not-a-uuid'])).status).toBe(400);
    });
    it('users can be created with branch access; invalid branches abort the creation', async () => {
      const ok = await t.http().post(`${API}/users`).set(auth(owner)).send({ email: 'new@tailor.test', fullName: 'New Staff', password: PW, roleCodes: ['TAILOR'], branchIds: [A] });
      expect(ok.status).toBe(201);
      expect(ok.body.branches).toHaveLength(1);
      const bad = await t.http().post(`${API}/users`).set(auth(owner)).send({ email: 'bad@tailor.test', fullName: 'Bad Staff', password: PW, roleCodes: ['TAILOR'], branchIds: ['00000000-0000-4000-8000-000000000000'] });
      expect(bad.status).toBe(400);
      expect(await t.prisma.user.count({ where: { email: 'bad@tailor.test' } })).toBe(0);
    });
    it('a Branch Manager may assign only branches they hold, and cannot strip access to other branches', async () => {
      const bm = await tok('bmA');
      // cannot grant B
      expect((await t.http().put(`${API}/users/${ids.cashA}/branches`).set(auth(bm)).send({ branchIds: [A, B] })).status).toBe(403);
      // clearing "my" share of cashAB keeps B
      const r = await t.http().put(`${API}/users/${ids.cashAB}/branches`).set(auth(bm)).send({ branchIds: [] });
      expect(r.status).toBe(200);
      const rows = await t.prisma.userBranchAccess.findMany({ where: { userId: ids.cashAB } });
      expect(rows.map((x) => x.branchId)).toEqual([B]);
      // granting A to a user who has no access yet is allowed only if the target is visible to me: cashNone is not
      expect((await t.http().put(`${API}/users/${ids.cashNone}/branches`).set(auth(bm)).send({ branchIds: [A] })).status).toBe(404);
    });
    it('a Branch Manager sees only people who share their branches, with other branches hidden', async () => {
      const bm = await tok('bmA');
      const list = await t.http().get(`${API}/users`).set(auth(bm));
      const emails = list.body.items.map((u: { email: string }) => u.email).sort();
      expect(emails).toEqual(['bma@tailor.test', 'casha@tailor.test', 'cashab@tailor.test']);
      const ab = list.body.items.find((u: { email: string }) => u.email === 'cashab@tailor.test');
      expect(ab.branches.map((b: { code: string }) => b.code)).toEqual(['KTM']); // PKR hidden from this viewer
      expect((await t.http().get(`${API}/users/${ids.cashB}`).set(auth(bm))).status).toBe(404);
      expect((await t.http().get(`${API}/users/${ids.bmB}`).set(auth(bm))).status).toBe(404);
      const owner404 = await t.prisma.user.findUniqueOrThrow({ where: { email: 'owner@tailor.test' } });
      expect((await t.http().get(`${API}/users/${owner404.id}`).set(auth(bm))).status).toBe(404);
    });
    it('head office sees everyone and can filter users by branch', async () => {
      expect((await t.http().get(`${API}/users`).set(auth(owner))).body.total).toBe(7);
      const f = await t.http().get(`${API}/users?branchId=${B}`).set(auth(owner));
      expect(f.body.items.map((u: { email: string }) => u.email).sort()).toEqual(['bmb@tailor.test', 'cashab@tailor.test', 'cashb@tailor.test']);
    });
  });

  describe('branch context guard (X-Branch-Id)', () => {
    const probe = (token: string, branch?: string) => {
      const r = t.http().get(`${API}/probe/branch`).set(auth(token));
      return branch === undefined ? r : r.set('X-Branch-Id', branch);
    };
    it('requires authentication', async () => expect((await t.http().get(`${API}/probe/branch`)).status).toBe(401));
    it('single-branch staff work without a header; multi-branch users must choose', async () => {
      const one = await probe(await tok('cashA'));
      expect(one.status).toBe(200);
      expect(one.body.branchId).toBe(A);
      expect((await probe(await tok('cashAB'))).status).toBe(400);
      expect((await probe(owner)).status).toBe(400);
      expect((await probe(await tok('cashNone'))).status).toBe(403); // no active branch at all
    });
    it('rejects malformed headers', async () => expect((await probe(await tok('cashAB'), 'abc')).status).toBe(400));
    it('rejects branches the user does not hold, with the same answer as nonexistent branches', async () => {
      const a = await probe(await tok('cashA'), B);
      const b = await probe(await tok('cashA'), '00000000-0000-4000-8000-000000000000');
      expect(a.status).toBe(403); expect(b.status).toBe(403);
      expect(a.body.message).toBe(b.body.message);
      expect((await probe(await tok('cashNone'), A)).status).toBe(403);
    });
    it('multi-branch users and head office can switch between permitted branches', async () => {
      const ab = await tok('cashAB');
      expect((await probe(ab, A)).body.branchId).toBe(A);
      expect((await probe(ab, B)).body.branchId).toBe(B);
      expect((await probe(owner, B)).body.branchId).toBe(B);
    });
    it('inactive branches are rejected for everyone, including head office, immediately', async () => {
      const c = await tok('cashA');
      expect((await probe(c)).status).toBe(200);
      await t.http().post(`${API}/branches/${A}/deactivate`).set(auth(owner));
      expect((await probe(c)).status).toBe(403);
      expect((await probe(owner, A)).status).toBe(403);
      await t.http().post(`${API}/branches/${A}/activate`).set(auth(owner));
      expect((await probe(c)).status).toBe(200);
    });
    it('removing a user\'s branch access cuts them off immediately', async () => {
      const c = await tok('cashAB');
      expect((await probe(c, B)).status).toBe(200);
      await t.http().put(`${API}/users/${ids.cashAB}/branches`).set(auth(owner)).send({ branchIds: [A] });
      expect((await probe(c, B)).status).toBe(403);
    });
  });

  describe('audit scoping', () => {
    beforeEach(async () => {
      const role = await t.prisma.role.findUniqueOrThrow({ where: { code: 'BRANCH_MANAGER' } });
      const p = await t.prisma.permission.findUniqueOrThrow({ where: { code: 'audit:read' } });
      await t.prisma.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
      await t.http().patch(`${API}/branches/${A}`).set(auth(owner)).send({ phone: '01-1' });
      await t.http().patch(`${API}/branches/${B}`).set(auth(owner)).send({ phone: '01-2' });
    });
    it('branch users see only events of their own branches (untagged events are hidden)', async () => {
      const bm = await tok('bmA');
      const r = await t.http().get(`${API}/audit-logs?limit=200`).set(auth(bm));
      expect(r.status).toBe(200);
      expect(r.body.length).toBeGreaterThan(0);
      expect(r.body.every((x: { branchId: string }) => x.branchId === A)).toBe(true);
      expect((await t.http().get(`${API}/audit-logs?branchId=${B}`).set(auth(bm))).body).toEqual([]);
    });
    it('head office sees all events and can filter by branch', async () => {
      const all = await t.http().get(`${API}/audit-logs?limit=200`).set(auth(owner));
      expect(all.body.some((x: { branchId: string | null }) => x.branchId === null)).toBe(true);
      const onlyB = await t.http().get(`${API}/audit-logs?branchId=${B}&limit=200`).set(auth(owner));
      expect(onlyB.body.length).toBeGreaterThan(0);
      expect(onlyB.body.every((x: { branchId: string }) => x.branchId === B)).toBe(true);
    });
    it('a branch cannot be hard-deleted while audit history references it', async () => {
      await expect(t.prisma.$executeRawUnsafe(`DELETE FROM branches WHERE id = '${A}'`)).rejects.toThrow();
      expect(await t.prisma.branch.count({ where: { id: A } })).toBe(1);
    });
  });
});
