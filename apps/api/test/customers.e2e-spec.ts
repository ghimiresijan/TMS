import { API, TestCtx, auth, createApp } from './helpers';
import { World, seedWorld } from './world';

describe('Phase 3: customers (e2e, real PostgreSQL)', () => {
  let t: TestCtx; let w: World;
  beforeAll(async () => { t = await createApp(); });
  afterAll(async () => { await t.app.close(); });
  beforeEach(async () => { w = await seedWorld(t); });

  const body = (n: number, over: object = {}) => ({ fullName: `Customer ${n}`, mobile: w.mob(n), gender: 'MALE', ...over });
  const create = (token: string, n: number, over: object = {}, branch?: string) => {
    const r = t.http().post(`${API}/customers`).set(auth(token));
    if (branch) r.set('X-Branch-Id', branch);
    return r.send(body(n, over));
  };
  const mk = async (n: number, over: object = {}) => (await create(await w.tok('salesA'), n, over)).body.id as string;

  describe('registration', () => {
    it('registers a customer: generated code, normalised mobile, registering branch from the verified context, audited', async () => {
      const r = await create(await w.tok('salesA'), 1, { mobile: '+977 984-1000001', whatsapp: '9801000001', address: { line1: 'Baneshwor', city: 'Kathmandu' }, notes: 'Prefers slim fit' });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ customerCode: 'C-000001', mobile: '9841000001', whatsapp: '9801000001', branchId: w.A, loyaltyPoints: 0, isActive: true });
      expect(r.body.addresses).toHaveLength(1);
      expect(r.body.addresses[0].isDefault).toBe(true);
      const log = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'customer.created' } });
      expect(log).toMatchObject({ branchId: w.A, entityId: r.body.id });
    });
    it('head office / multi-branch staff must choose a branch; it must be one they hold', async () => {
      expect((await create(w.owner, 1)).status).toBe(400);
      expect((await create(w.owner, 1, {}, w.B)).body.branchId).toBe(w.B);
      expect((await create(await w.tok('salesAB'), 2)).status).toBe(400);
      expect((await create(await w.tok('salesA'), 3, {}, w.B)).status).toBe(403);
    });
    it('the registering branch cannot be spoofed through the request body', async () => {
      expect((await create(await w.tok('salesA'), 1, { branchId: w.B })).status).toBe(400);
      expect((await create(await w.tok('salesA'), 2, { companyId: 'x', loyaltyPoints: 999, isActive: false })).status).toBe(400);
    });
    it.each([
      ['landline', { mobile: '014123456' }], ['too short', { mobile: '98412' }], ['foreign +1', { mobile: '+14155552671' }], ['letters', { mobile: 'abcdefghij' }],
      ['bad whatsapp', { whatsapp: '123' }], ['bad gender', { gender: 'robot' }], ['short name', { fullName: 'A' }], ['huge notes', { notes: 'x'.repeat(2001) }], ['address without line', { address: { city: 'KTM' } }],
    ])('rejects invalid input: %s', async (_n, over) => {
      expect((await create(await w.tok('salesA'), 1, over)).status).toBe(400);
      expect(await t.prisma.customer.count()).toBe(0);
    });
    it('trims names and normalises formatting variants to one mobile (duplicates are caught across formats)', async () => {
      const first = await create(await w.tok('salesA'), 1, { fullName: '  Ram Bahadur  ', mobile: '9841000001' });
      expect(first.body.fullName).toBe('Ram Bahadur');
      const sales = await w.tok('salesA');
      for (const m of ['+977-9841000001', '984 100 0001', '00977 9841000001']) {
        const dup = await create(sales, 2, { mobile: m });
        expect(dup.status).toBe(409);
        expect(dup.body.existingCustomerId).toBe(first.body.id);
        expect(dup.body).toMatchObject({ statusCode: 409, error: 'Conflict' }); // consistent error shape even with extra fields
      }
    });
    it('same mobile may exist in different companies', async () => {
      await mk(1);
      const other = await t.prisma.company.create({ data: { name: 'Other Co' } });
      const ob = await t.prisma.branch.create({ data: { companyId: other.id, code: 'OTH', name: 'Other' } });
      await t.prisma.customer.create({ data: { companyId: other.id, branchId: ob.id, customerCode: 'C-000001', fullName: 'X', mobile: w.mob(1), gender: 'MALE' } });
      expect(await t.prisma.customer.count()).toBe(2);
    });
    it('customer codes are unique and gapless under concurrency; failed registrations do not burn numbers', async () => {
      const sales = await w.tok('salesA');
      const rs = await Promise.all([1, 2, 3, 4, 5].map((n) => create(sales, n)));
      expect(rs.every((r) => r.status === 201)).toBe(true);
      expect(rs.map((r) => r.body.customerCode).sort()).toEqual(['C-000001', 'C-000002', 'C-000003', 'C-000004', 'C-000005']);
      const race = await Promise.all([6, 6, 6, 6].map(() => create(sales, 6)));
      expect(race.filter((r) => r.status === 201)).toHaveLength(1);
      expect(race.filter((r) => r.status === 409)).toHaveLength(3);
      expect((await create(sales, 7)).body.customerCode).toBe('C-000007'); // no gap after the rolled-back attempts
    });
  });

  describe('authorization', () => {
    it('role matrix: who may read / create / update customers', async () => {
      const id = await mk(1);
      const can = async (key: string) => {
        const tk = await w.tok(key);
        return {
          read: (await t.http().get(`${API}/customers/${id}`).set(auth(tk))).status,
          create: (await create(tk, 50 + Math.floor(Math.random() * 1000))).status,
          update: (await t.http().patch(`${API}/customers/${id}`).set(auth(tk)).send({ notes: 'n' })).status,
        };
      };
      expect(await can('tailorA')).toEqual({ read: 403, create: 403, update: 403 });
      expect(await can('acctA')).toEqual({ read: 200, create: 403, update: 403 });
      expect(await can('cashA')).toEqual({ read: 200, create: 201, update: 403 });
      expect(await can('salesA')).toEqual({ read: 200, create: 201, update: 200 });
      expect(await can('bmA')).toEqual({ read: 200, create: 201, update: 200 });
    });
    it('staff without any active branch are locked out of customer data, even with the permission', async () => {
      const tk = await w.tok('cashNone');
      expect((await t.http().get(`${API}/customers`).set(auth(tk))).status).toBe(403);
      expect((await create(tk, 1)).status).toBe(403);
    });
    it('unauthenticated requests are rejected', async () => expect((await t.http().get(`${API}/customers`)).status).toBe(401));
    it('customers of another company are invisible and untouchable', async () => {
      const other = await t.prisma.company.create({ data: { name: 'Other Co' } });
      const ob = await t.prisma.branch.create({ data: { companyId: other.id, code: 'OTH', name: 'Other' } });
      const foreign = await t.prisma.customer.create({ data: { companyId: other.id, branchId: ob.id, customerCode: 'C-000001', fullName: 'Foreign', mobile: w.mob(9), gender: 'MALE' } });
      for (const [m, p, b] of [['get', ''], ['patch', '', { notes: 'x' }], ['post', '/deactivate'], ['get', '/loyalty'], ['post', '/addresses', { line1: 'Somewhere' }], ['post', '/loyalty', { points: 5, reason: 'bonus' }]] as [string, string, object?][]) {
        const r = await (t.http() as unknown as Record<string, (u: string) => import('supertest').Test>)[m](`${API}/customers/${foreign.id}${p}`).set(auth(w.owner)).send(b ?? {});
        expect(r.status).toBe(404);
      }
      expect((await t.http().get(`${API}/customers`).set(auth(w.owner))).body.total).toBe(0);
    });
  });

  describe('search, listing and detail', () => {
    beforeEach(async () => {
      const sales = await w.tok('salesA');
      await create(sales, 1, { fullName: 'Sita Sharma', gender: 'FEMALE' });
      await create(sales, 2, { fullName: 'Ram Thapa' });
      await create(sales, 3, { fullName: 'Rama Karki' });
      await create(w.owner, 4, { fullName: 'Hari Gurung' }, w.B);
    });
    const list = async (qs: string) => (await t.http().get(`${API}/customers${qs}`).set(auth(w.owner))).body;
    it('searches by name fragment (case-insensitive), by code and by mobile digits', async () => {
      expect((await list('?q=ram')).items.map((c: { fullName: string }) => c.fullName).sort()).toEqual(['Ram Thapa', 'Rama Karki']);
      expect((await list('?q=C-000004')).items[0].fullName).toBe('Hari Gurung');
      expect((await list(`?q=${w.mob(2).slice(-6)}`)).items[0].fullName).toBe('Ram Thapa');
      expect((await list('?q=zzzz')).total).toBe(0);
    });
    it('filters by gender, branch and status; paginates deterministically', async () => {
      expect((await list('?gender=FEMALE')).total).toBe(1);
      expect((await list(`?branchId=${w.B}`)).items.map((c: { fullName: string }) => c.fullName)).toEqual(['Hari Gurung']);
      const p1 = await list('?limit=2&offset=0'); const p2 = await list('?limit=2&offset=2');
      expect(p1.total).toBe(4);
      expect([...p1.items, ...p2.items].map((c: { id: string }) => c.id)).toHaveLength(new Set([...p1.items, ...p2.items].map((c: { id: string }) => c.id)).size);
      expect((await list('?isActive=false')).total).toBe(0);
    });
    it('rejects abusive pagination and unknown filters', async () => {
      expect((await t.http().get(`${API}/customers?limit=1000`).set(auth(w.owner))).status).toBe(400);
      expect((await t.http().get(`${API}/customers?offset=-1`).set(auth(w.owner))).status).toBe(400);
      expect((await t.http().get(`${API}/customers?gender=x`).set(auth(w.owner))).status).toBe(400);
    });
    it('detail includes addresses, counts and never leaks internal fields', async () => {
      const id = (await list('?q=Sita')).items[0].id;
      const d = (await t.http().get(`${API}/customers/${id}`).set(auth(w.owner))).body;
      expect(d).toMatchObject({ fullName: 'Sita Sharma', measurementProfileCount: 0, designCount: 0 });
      expect(d.companyId).toBeUndefined();
      expect((await t.http().get(`${API}/customers/not-a-uuid`).set(auth(w.owner))).status).toBe(400);
      expect((await t.http().get(`${API}/customers/00000000-0000-4000-8000-000000000000`).set(auth(w.owner))).status).toBe(404);
    });
  });

  describe('updates and lifecycle', () => {
    it('updates fields, clears optional ones with null, and audits the change', async () => {
      const id = await mk(1, { whatsapp: '9801000001', notes: 'old' });
      const r = await t.http().patch(`${API}/customers/${id}`).set(auth(w.owner)).send({ fullName: 'New Name', whatsapp: null, notes: null, gender: 'OTHER' });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ fullName: 'New Name', whatsapp: null, notes: null, gender: 'OTHER' });
      expect(await t.prisma.auditLog.count({ where: { action: 'customer.updated', entityId: id } })).toBe(1);
    });
    it('cannot change the mobile to one already in use, or to an invalid one; code and branch are immutable', async () => {
      const a = await mk(1); await mk(2);
      expect((await t.http().patch(`${API}/customers/${a}`).set(auth(w.owner)).send({ mobile: w.mob(2) })).status).toBe(409);
      expect((await t.http().patch(`${API}/customers/${a}`).set(auth(w.owner)).send({ mobile: '123' })).status).toBe(400);
      expect((await t.http().patch(`${API}/customers/${a}`).set(auth(w.owner)).send({ customerCode: 'C-999999' })).status).toBe(400);
      expect((await t.http().patch(`${API}/customers/${a}`).set(auth(w.owner)).send({ branchId: w.B })).status).toBe(400);
      expect((await t.http().patch(`${API}/customers/${a}`).set(auth(w.owner)).send({ mobile: '9849999999' })).body.mobile).toBe('9849999999');
    });
    it('deactivate / activate, and filter by status', async () => {
      const id = await mk(1);
      expect((await t.http().post(`${API}/customers/${id}/deactivate`).set(auth(w.owner))).body.isActive).toBe(false);
      expect((await t.http().get(`${API}/customers?isActive=false`).set(auth(w.owner))).body.total).toBe(1);
      expect((await t.http().post(`${API}/customers/${id}/activate`).set(auth(w.owner))).body.isActive).toBe(true);
    });
  });

  describe('addresses', () => {
    it('the first address is default; a new default replaces it; exactly one default always exists', async () => {
      const id = await mk(1);
      const a1 = (await t.http().post(`${API}/customers/${id}/addresses`).set(auth(w.owner)).send({ line1: 'Home street' })).body;
      expect(a1.isDefault).toBe(true);
      const a2 = (await t.http().post(`${API}/customers/${id}/addresses`).set(auth(w.owner)).send({ line1: 'Office road' })).body;
      expect(a2.isDefault).toBe(false);
      await t.http().post(`${API}/customers/${id}/addresses`).set(auth(w.owner)).send({ line1: 'Shop lane', isDefault: true });
      const rows = await t.prisma.customerAddress.findMany({ where: { customerId: id } });
      expect(rows.filter((r) => r.isDefault)).toHaveLength(1);
      expect(rows.find((r) => r.isDefault)?.line1).toBe('Shop lane');
    });
    it('the database itself refuses two default addresses', async () => {
      const id = await mk(1);
      await t.prisma.customerAddress.create({ data: { customerId: id, line1: 'one', isDefault: true } });
      await expect(t.prisma.customerAddress.create({ data: { customerId: id, line1: 'two', isDefault: true } })).rejects.toThrow();
    });
    it('deleting the default promotes the oldest remaining; cannot unset the only default directly', async () => {
      const id = await mk(1);
      const a1 = (await t.http().post(`${API}/customers/${id}/addresses`).set(auth(w.owner)).send({ line1: 'First' })).body;
      const a2 = (await t.http().post(`${API}/customers/${id}/addresses`).set(auth(w.owner)).send({ line1: 'Second' })).body;
      expect((await t.http().patch(`${API}/customers/${id}/addresses/${a1.id}`).set(auth(w.owner)).send({ isDefault: false })).status).toBe(400);
      expect((await t.http().delete(`${API}/customers/${id}/addresses/${a1.id}`).set(auth(w.owner))).status).toBe(204);
      expect((await t.prisma.customerAddress.findUniqueOrThrow({ where: { id: a2.id } })).isDefault).toBe(true);
    });
    it("an address id belonging to another customer cannot be used", async () => {
      const c1 = await mk(1); const c2 = await mk(2);
      const a = (await t.http().post(`${API}/customers/${c1}/addresses`).set(auth(w.owner)).send({ line1: 'Mine' })).body;
      expect((await t.http().patch(`${API}/customers/${c2}/addresses/${a.id}`).set(auth(w.owner)).send({ line1: 'Stolen' })).status).toBe(404);
      expect((await t.http().delete(`${API}/customers/${c2}/addresses/${a.id}`).set(auth(w.owner))).status).toBe(404);
    });
    it('caps addresses per customer', async () => {
      const id = await mk(1);
      for (let i = 0; i < 10; i++) expect((await t.http().post(`${API}/customers/${id}/addresses`).set(auth(w.owner)).send({ line1: `Address ${i}` })).status).toBe(201);
      expect((await t.http().post(`${API}/customers/${id}/addresses`).set(auth(w.owner)).send({ line1: 'One too many' })).status).toBe(400);
    });
  });

  describe('loyalty points', () => {
    const adjust = (id: string, points: number, reason = 'test adjustment', tk = w.owner) => t.http().post(`${API}/customers/${id}/loyalty`).set(auth(tk)).send({ points, reason });
    it('earns and redeems with a running balance ledger', async () => {
      const id = await mk(1);
      expect((await adjust(id, 100, 'welcome bonus')).body.balance).toBe(100);
      const r = await adjust(id, -30, 'redeemed on invoice');
      expect(r.body.balance).toBe(70);
      const h = (await t.http().get(`${API}/customers/${id}/loyalty`).set(auth(w.owner))).body;
      expect(h.balance).toBe(70);
      expect(h.items.map((x: { points: number; balanceAfter: number }) => [x.points, x.balanceAfter])).toEqual([[-30, 70], [100, 100]]);
    });
    it('refuses to go negative and rejects zero / absurd / reasonless adjustments', async () => {
      const id = await mk(1);
      await adjust(id, 10);
      expect((await adjust(id, -11)).status).toBe(409);
      expect((await adjust(id, 0)).status).toBe(400);
      expect((await adjust(id, 100001)).status).toBe(400);
      expect((await adjust(id, 5, 'x')).status).toBe(400);
      expect((await adjust(id, 1.5)).status).toBe(400);
      expect((await t.prisma.customer.findUniqueOrThrow({ where: { id } })).loyaltyPoints).toBe(10);
    });
    it('concurrent redemptions can never overspend the balance', async () => {
      const id = await mk(1);
      await adjust(id, 100);
      const rs = await Promise.all([1, 2, 3, 4, 5].map(() => adjust(id, -30)));
      expect(rs.filter((r) => r.status === 200)).toHaveLength(3);
      expect(rs.filter((r) => r.status === 409)).toHaveLength(2);
      expect((await t.prisma.customer.findUniqueOrThrow({ where: { id } })).loyaltyPoints).toBe(10);
      const ledger = await t.prisma.loyaltyTransaction.findMany({ where: { customerId: id } });
      expect(ledger.reduce((s, x) => s + x.points, 0)).toBe(10); // ledger always reconciles with the balance
    });
    it('only users with loyalty_adjust may adjust; inactive customers cannot be adjusted; the DB forbids a negative balance', async () => {
      const id = await mk(1);
      expect((await adjust(id, 5, 'try as sales', await w.tok('salesA'))).status).toBe(403);
      expect((await adjust(id, 5, 'as branch manager', await w.tok('bmA'))).status).toBe(200);
      await t.http().post(`${API}/customers/${id}/deactivate`).set(auth(w.owner));
      expect((await adjust(id, 5)).status).toBe(409);
      await expect(t.prisma.$executeRawUnsafe(`UPDATE customers SET loyalty_points = -1 WHERE id = '${id}'`)).rejects.toThrow();
    });
  });
});
