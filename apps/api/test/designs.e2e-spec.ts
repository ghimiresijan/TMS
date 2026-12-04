import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { createHash } from 'crypto';
import { API, TestCtx, auth, createApp } from './helpers';
import { PNG, World, seedWorld } from './world';

describe('Phase 3: customer design images (e2e, real PostgreSQL + filesystem)', () => {
  let t: TestCtx; let w: World; let cust: string; let sales: string;
  const uploadDir = process.env.UPLOAD_DIR as string;
  beforeAll(async () => { t = await createApp(); });
  afterAll(async () => { await t.app.close(); });
  beforeEach(async () => {
    w = await seedWorld(t); sales = await w.tok('salesA');
    cust = (await t.http().post(`${API}/customers`).set(auth(sales)).send({ fullName: 'Sita Sharma', mobile: w.mob(1), gender: 'FEMALE' })).body.id;
  });
  const up = (file: Buffer | null, fields: Record<string, string> = { title: 'Blouse back design' }, filename = 'design.png', ctype = 'image/png', tk = sales, c = cust) => {
    const r = t.http().post(`${API}/customers/${c}/designs`).set(auth(tk));
    for (const [k, v] of Object.entries(fields)) r.field(k, v);
    if (file) r.attach('file', file, { filename, contentType: ctype });
    return r;
  };
  const files = () => (existsSync(uploadDir) ? readdirSync(uploadDir) : []);

  it('uploads an image, stores it privately under a random name, and never exposes the storage key', async () => {
    const before = files().length;
    const r = await up(PNG, { title: 'Blouse back design', garmentType: 'BLOUSE', notes: 'Deep U neck' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ title: 'Blouse back design', garmentType: 'BLOUSE', mimeType: 'image/png', sizeBytes: PNG.length, customerId: cust });
    expect(JSON.stringify(r.body)).not.toMatch(/fileKey|file_key|sha256|\.png"/);
    const row = await t.prisma.customerDesign.findFirstOrThrow();
    expect(row.fileKey).toMatch(/^[a-f0-9]{32}\.png$/);
    expect(row.sha256).toBe(createHash('sha256').update(PNG).digest('hex'));
    expect(files().length).toBe(before + 1);
    expect(readFileSync(join(uploadDir, row.fileKey)).equals(PNG)).toBe(true);
    expect(await t.prisma.auditLog.count({ where: { action: 'design.uploaded' } })).toBe(1);
  });
  it('serves the file only to authorised users, as a private non-sniffable image', async () => {
    const d = (await up(PNG)).body;
    const r = await t.http().get(`${API}/designs/${d.id}/file`).set(auth(await w.tok('tailorA'))).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (x: Buffer) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['cache-control']).toMatch(/private/);
    expect((r.body as Buffer).equals(PNG)).toBe(true);
    expect((await t.http().get(`${API}/designs/${d.id}/file`)).status).toBe(401);
    expect((await t.http().get(`${API}/designs/${d.id}/file`).set(auth(await w.tok('cashA')))).status).toBe(403);
    expect((await t.http().get(`${API}/designs/00000000-0000-4000-8000-000000000000/file`).set(auth(sales))).status).toBe(404);
  });
  it('trusts content, not the client: wrong extension / content-type is fine for a real image, and disguised files are rejected', async () => {
    const before = files().length;
    expect((await up(PNG, undefined, 'photo.txt', 'text/plain')).status).toBe(201);
    expect((await up(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), undefined, 'x.png', 'image/png')).status).toBe(415);
    expect((await up(Buffer.from('MZ\x90\x00 pretend exe'), undefined, 'x.jpg', 'image/jpeg')).status).toBe(415);
    expect((await up(Buffer.from('GIF89a....'), undefined, 'x.gif', 'image/gif')).status).toBe(415);
    expect(files().length).toBe(before + 1);
    expect(await t.prisma.customerDesign.count()).toBe(1);
  });
  it('rejects missing, empty and oversized files and invalid fields', async () => {
    expect((await up(null)).status).toBe(400);
    expect((await up(Buffer.alloc(0))).status).toBe(400);
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    expect((await up(big)).status).toBe(413);
    expect((await up(PNG, {})).status).toBe(400);
    expect((await up(PNG, { title: 'ok title', garmentType: 'TUXEDO' })).status).toBe(400);
    expect((await up(PNG, { title: 'ok title', customerId: 'x' })).status).toBe(400);
    expect(await t.prisma.customerDesign.count()).toBe(0);
  });
  it('lists designs newest first; delete removes both the record and the file', async () => {
    const a = (await up(PNG, { title: 'First design' })).body; const b = (await up(PNG, { title: 'Second design' })).body;
    const list = (await t.http().get(`${API}/customers/${cust}/designs`).set(auth(sales))).body;
    expect(list.map((x: { title: string }) => x.title)).toEqual(['Second design', 'First design']);
    const key = (await t.prisma.customerDesign.findUniqueOrThrow({ where: { id: a.id } })).fileKey;
    expect(existsSync(join(uploadDir, key))).toBe(true);
    expect((await t.http().delete(`${API}/designs/${a.id}`).set(auth(sales))).status).toBe(204);
    expect(existsSync(join(uploadDir, key))).toBe(false);
    expect((await t.http().get(`${API}/designs/${a.id}/file`).set(auth(sales))).status).toBe(404);
    expect((await t.http().get(`${API}/customers/${cust}/designs`).set(auth(sales))).body.map((x: { id: string }) => x.id)).toEqual([b.id]);
    expect(await t.prisma.auditLog.count({ where: { action: 'design.deleted' } })).toBe(1);
  });
  it('role matrix: tailors can view but not upload or delete; cashiers have no access', async () => {
    const d = (await up(PNG)).body;
    const tailor = await w.tok('tailorA'); const cashier = await w.tok('cashA');
    expect((await t.http().get(`${API}/customers/${cust}/designs`).set(auth(tailor))).status).toBe(200);
    expect((await up(PNG, undefined, 'a.png', 'image/png', tailor)).status).toBe(403);
    expect((await t.http().delete(`${API}/designs/${d.id}`).set(auth(tailor))).status).toBe(403);
    expect((await t.http().get(`${API}/customers/${cust}/designs`).set(auth(cashier))).status).toBe(403);
    expect((await up(PNG, undefined, 'a.png', 'image/png', await w.tok('bmA'))).status).toBe(201);
  });
  it('inactive customers cannot receive uploads; other companies cannot reach or delete designs', async () => {
    const d = (await up(PNG)).body;
    const other = await t.prisma.company.create({ data: { name: 'Other' } });
    const ob = await t.prisma.branch.create({ data: { companyId: other.id, code: 'OTH', name: 'O' } });
    const fc = await t.prisma.customer.create({ data: { companyId: other.id, branchId: ob.id, customerCode: 'C-000001', fullName: 'F', mobile: w.mob(9), gender: 'MALE' } });
    const fd = await t.prisma.customerDesign.create({ data: { companyId: other.id, customerId: fc.id, title: 'foreign', fileKey: 'f'.repeat(32) + '.png', mimeType: 'image/png', sizeBytes: 1, sha256: 'x' } });
    expect((await t.http().get(`${API}/designs/${fd.id}/file`).set(auth(w.owner))).status).toBe(404);
    expect((await t.http().delete(`${API}/designs/${fd.id}`).set(auth(w.owner))).status).toBe(404);
    expect((await up(PNG, undefined, 'a.png', 'image/png', w.owner, fc.id)).status).toBe(404);
    expect((await t.http().get(`${API}/customers/${fc.id}/designs`).set(auth(w.owner))).status).toBe(404);
    await t.http().post(`${API}/customers/${cust}/deactivate`).set(auth(w.owner));
    expect((await up(PNG)).status).toBe(409);
    expect((await t.http().get(`${API}/designs/${d.id}/file`).set(auth(sales))).status).toBe(200); // existing files stay viewable
  });
  it('limits the number of designs per customer', async () => {
    await t.prisma.customerDesign.createMany({ data: Array.from({ length: 50 }, (_, i) => ({ companyId: w.companyId, customerId: cust, title: `d${i}`, fileKey: `${String(i).padStart(32, '0')}.png`, mimeType: 'image/png', sizeBytes: 1, sha256: 'x' })) });
    expect((await up(PNG)).status).toBe(400);
  });
});
