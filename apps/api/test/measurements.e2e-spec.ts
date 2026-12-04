import { API, TestCtx, auth, createApp } from './helpers';
import { SHIRT_VALUES, World, seedWorld } from './world';

describe('Phase 3: measurements (e2e, real PostgreSQL)', () => {
  let t: TestCtx; let w: World; let cust: string; let sales: string;
  beforeAll(async () => { t = await createApp(); });
  afterAll(async () => { await t.app.close(); });
  beforeEach(async () => {
    w = await seedWorld(t); sales = await w.tok('salesA');
    cust = (await t.http().post(`${API}/customers`).set(auth(sales)).send({ fullName: 'Sita Sharma', mobile: w.mob(1), gender: 'FEMALE' })).body.id;
  });
  const post = (c: string, body: object, tk = sales) => t.http().post(`${API}/customers/${c}/measurements`).set(auth(tk)).send(body);
  const shirt = (over: object = {}) => ({ garmentType: 'SHIRT', name: 'Regular fit', unit: 'INCH', values: SHIRT_VALUES, ...over });
  const mkProfile = async (over: object = {}) => (await post(cust, shirt(over))).body;

  describe('templates', () => {
    it('lists a standard template for every one of the 20 garments (9 gents, 11 ladies)', async () => {
      const r = await t.http().get(`${API}/measurement-templates`).set(auth(sales));
      expect(r.status).toBe(200);
      expect(r.body).toHaveLength(20);
      expect(r.body.every((x: { effective: boolean; isSystem: boolean }) => x.effective && x.isSystem)).toBe(true);
      expect(r.body.filter((x: { category: string }) => x.category === 'GENTS')).toHaveLength(9);
      expect((await t.http().get(`${API}/measurement-templates?garmentType=DHAKA_TOPI`).set(auth(sales))).body[0].fields[0].key).toBe('head');
    });
    it('a company template overrides the built-in one; deactivating it restores the built-in', async () => {
      const mine = await t.http().post(`${API}/measurement-templates`).set(auth(w.owner)).send({ garmentType: 'SHIRT', name: 'House shirt', fields: [{ key: 'chest', label: 'Chest', required: true }, { key: 'back_width', label: 'Back width', required: true }] });
      expect(mine.status).toBe(201);
      expect((await post(cust, shirt())).status).toBe(400); // built-in values no longer satisfy the house template
      const ok = await post(cust, shirt({ values: [{ key: 'chest', value: 38 }, { key: 'back_width', value: 16 }] }));
      expect(ok.status).toBe(201);
      expect((await t.http().get(`${API}/measurement-templates?garmentType=SHIRT`).set(auth(sales))).body.find((x: { effective: boolean }) => x.effective).name).toBe('House shirt');
      expect((await t.http().post(`${API}/measurement-templates/${mine.body.id}/deactivate`).set(auth(w.owner))).status).toBe(204);
      expect((await post(cust, shirt({ name: 'After revert' }))).status).toBe(201);
    });
    it('only head office may manage templates; invalid definitions and built-ins are protected', async () => {
      const def = { garmentType: 'PANT', name: 'X Pant', fields: [{ key: 'waist', label: 'Waist', required: true }] };
      expect((await t.http().post(`${API}/measurement-templates`).set(auth(await w.tok('bmA'))).send(def)).status).toBe(403);
      for (const fields of [[], [{ key: 'Bad Key', label: 'x' }], [{ key: 'a', label: 'A' }, { key: 'a', label: 'B' }], [{ key: 'custom_x', label: 'X' }]])
        expect((await t.http().post(`${API}/measurement-templates`).set(auth(w.owner)).send({ ...def, fields })).status).toBe(400);
      const sys = await t.prisma.measurementTemplate.findFirstOrThrow({ where: { isSystem: true } });
      expect((await t.http().post(`${API}/measurement-templates/${sys.id}/deactivate`).set(auth(w.owner))).status).toBe(404);
    });
  });

  describe('profiles and validation', () => {
    it('creates a profile with version 1 and exposes only minimal customer identity (no phone numbers)', async () => {
      const r = await post(cust, shirt({ notes: 'Customer likes it loose' }));
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ garmentType: 'SHIRT', category: 'GENTS', isDefault: true, currentVersion: 1 });
      expect(r.body.version).toMatchObject({ versionNo: 1, unit: 'INCH', notes: 'Customer likes it loose' });
      expect(r.body.version.values.map((v: { key: string }) => v.key)).toEqual(['shoulder', 'chest', 'sleeve', 'length']);
      expect(r.body.customer).toEqual({ id: cust, customerCode: 'C-000001', fullName: 'Sita Sharma' });
      expect(JSON.stringify(r.body)).not.toMatch(new RegExp(w.mob(1)));
      expect(await t.prisma.auditLog.count({ where: { action: 'measurement.profile_created' } })).toBe(1);
    });
    it('rejects missing required fields and reports every problem together', async () => {
      const r = await post(cust, shirt({ values: [{ key: 'chest', value: 38 }] }));
      expect(r.status).toBe(400);
      expect(r.body).toMatchObject({ statusCode: 400, error: 'Bad Request', message: 'Invalid measurements' });
      expect(r.body.problems).toEqual(expect.arrayContaining(['Shoulder is required', 'Sleeve is required', 'Length is required']));
    });
    it.each([
      ['unknown key without a label', [{ key: 'wingspan', value: 5 }]], ['zero', [{ key: 'chest', value: 0 }]], ['negative', [{ key: 'chest', value: -3 }]],
      ['too large for inches', [{ key: 'chest', value: 121 }]], ['3 decimals', [{ key: 'chest', value: 38.123 }]], ['text value', [{ key: 'chest', value: 'big' }]],
      ['duplicate field', [{ key: 'chest', value: 38 }, { key: 'chest', value: 39 }]],
    ])('rejects %s', async (_n, extra) => {
      const base = SHIRT_VALUES.filter((v) => !(extra as { key: string }[]).some((e) => e.key === v.key));
      expect((await post(cust, shirt({ values: [...base, ...(extra as object[])] }))).status).toBe(400);
    });
    it('accepts custom fields (key derived from the label) and keeps them after template fields', async () => {
      const r = await post(cust, shirt({ values: [...SHIRT_VALUES, { label: 'Back Width', value: 16.25 }] }));
      expect(r.status).toBe(201);
      const last = r.body.version.values.at(-1);
      expect(last).toMatchObject({ key: 'custom_back_width', label: 'Back Width', value: 16.25, isCustom: true });
    });
    it('rejects bad request shapes: empty values, unknown garment, bad unit, extra fields', async () => {
      for (const over of [{ values: [] }, { garmentType: 'TUXEDO' }, { unit: 'FEET' }, { name: 'x' }, { customerId: 'z' }]) expect((await post(cust, shirt(over))).status).toBe(400);
      expect(await t.prisma.measurementProfile.count()).toBe(0);
    });
    it('supports multiple profiles per garment; exactly one default; a new default replaces the old', async () => {
      const p1 = await mkProfile({ name: 'Slim' });
      const p2 = await mkProfile({ name: 'Wedding' });
      expect(p1.isDefault).toBe(true); expect(p2.isDefault).toBe(false);
      const p3 = await mkProfile({ name: 'Formal', isDefault: true });
      expect(p3.isDefault).toBe(true);
      const defaults = await t.prisma.measurementProfile.findMany({ where: { customerId: cust, garmentType: 'SHIRT', isDefault: true } });
      expect(defaults.map((d) => d.name)).toEqual(['Formal']);
      const pant = await post(cust, { garmentType: 'PANT', name: 'Pant', unit: 'CM', values: [{ key: 'waist', value: 80 }, { key: 'hip', value: 95 }, { key: 'inseam', value: 78 }, { key: 'length', value: 102 }] });
      expect(pant.body.isDefault).toBe(true); // defaults are per garment type
      const list = await t.http().get(`${API}/customers/${cust}/measurements`).set(auth(sales));
      expect(list.body).toHaveLength(4);
      expect((await t.http().get(`${API}/customers/${cust}/measurements?garmentType=PANT`).set(auth(sales))).body).toHaveLength(1);
      await expect(t.prisma.measurementProfile.update({ where: { id: p1.id }, data: { isDefault: true } })).rejects.toThrow(); // DB-level single default
    });
    it('inactive and foreign customers are refused', async () => {
      await t.http().post(`${API}/customers/${cust}/deactivate`).set(auth(w.owner));
      expect((await post(cust, shirt())).status).toBe(409);
      const other = await t.prisma.company.create({ data: { name: 'Other' } });
      const ob = await t.prisma.branch.create({ data: { companyId: other.id, code: 'OTH', name: 'O' } });
      const fc = await t.prisma.customer.create({ data: { companyId: other.id, branchId: ob.id, customerCode: 'C-000001', fullName: 'F', mobile: w.mob(9), gender: 'MALE' } });
      expect((await post(fc.id, shirt(), w.owner)).status).toBe(404);
      expect((await t.http().get(`${API}/customers/${fc.id}/measurements`).set(auth(w.owner))).status).toBe(404);
    });
  });

  describe('versions, history and snapshots', () => {
    it('each revision is a new version; history keeps every earlier version unchanged', async () => {
      const p = await mkProfile();
      const revised = SHIRT_VALUES.map((v) => (v.key === 'chest' ? { ...v, value: 40 } : v));
      const r = await t.http().put(`${API}/measurement-profiles/${p.id}/versions`).set(auth(sales)).send({ baseVersion: 1, unit: 'INCH', values: revised, notes: 'Gained weight' });
      expect(r.status).toBe(201);
      expect(r.body.versionNo).toBe(2);
      const now = (await t.http().get(`${API}/measurement-profiles/${p.id}`).set(auth(sales))).body;
      expect(now.currentVersion).toBe(2);
      expect(now.version.values.find((v: { key: string }) => v.key === 'chest').value).toBe(40);
      const v1 = (await t.http().get(`${API}/measurement-profiles/${p.id}/versions/1`).set(auth(sales))).body;
      expect(v1.values.find((v: { key: string }) => v.key === 'chest').value).toBe(38); // the snapshot is intact
      const hist = (await t.http().get(`${API}/measurement-profiles/${p.id}/versions`).set(auth(sales))).body;
      expect(hist.map((v: { versionNo: number }) => v.versionNo)).toEqual([2, 1]);
      expect((await t.http().get(`${API}/measurement-profiles/${p.id}/versions/9`).set(auth(sales))).status).toBe(404);
    });
    it('a stale edit is refused with 409 and the current version number', async () => {
      const p = await mkProfile();
      const put = (base: number) => t.http().put(`${API}/measurement-profiles/${p.id}/versions`).set(auth(sales)).send({ baseVersion: base, unit: 'INCH', values: SHIRT_VALUES });
      expect((await put(1)).status).toBe(201);
      const stale = await put(1);
      expect(stale.status).toBe(409);
      expect(stale.body.currentVersion).toBe(2);
      expect(stale.body).toMatchObject({ statusCode: 409, error: 'Conflict' });
      expect((await put(5)).status).toBe(409);
    });
    it('concurrent edits from the same base: exactly one wins, no version number is skipped or duplicated', async () => {
      const p = await mkProfile();
      const rs = await Promise.all([1, 2, 3, 4].map(() => t.http().put(`${API}/measurement-profiles/${p.id}/versions`).set(auth(sales)).send({ baseVersion: 1, unit: 'INCH', values: SHIRT_VALUES })));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 409)).toHaveLength(3);
      expect((await t.prisma.measurementVersion.findMany({ where: { profileId: p.id }, orderBy: { versionNo: 'asc' } })).map((v) => v.versionNo)).toEqual([1, 2]);
    });
    it('a revision may switch unit; validation uses the new unit', async () => {
      const p = await mkProfile();
      const cm = SHIRT_VALUES.map((v) => ({ ...v, value: Math.round(v.value * 2.54 * 100) / 100 }));
      const r = await t.http().put(`${API}/measurement-profiles/${p.id}/versions`).set(auth(sales)).send({ baseVersion: 1, unit: 'CM', values: cm });
      expect(r.body.unit).toBe('CM');
      expect((await t.http().get(`${API}/measurement-profiles/${p.id}/versions/1`).set(auth(sales))).body.unit).toBe('INCH');
    });
    it('saved versions are immutable at the database level (UPDATE and DELETE both refused)', async () => {
      const p = await mkProfile();
      const v = await t.prisma.measurementVersion.findFirstOrThrow({ where: { profileId: p.id } });
      await expect(t.prisma.measurementVersion.update({ where: { id: v.id }, data: { notes: 'tampered' } })).rejects.toThrow(/immutable/);
      await expect(t.prisma.measurementVersion.delete({ where: { id: v.id } })).rejects.toThrow(/immutable/);
      await expect(t.prisma.measurementValue.updateMany({ where: { versionId: v.id }, data: { value: 1 } })).rejects.toThrow(/immutable/);
      await expect(t.prisma.measurementValue.deleteMany({ where: { versionId: v.id } })).rejects.toThrow(/immutable/);
      await expect(t.prisma.$executeRawUnsafe(`INSERT INTO measurement_values (version_id, field_key, label, value) VALUES ('${v.id}', 'x', 'X', -5)`)).rejects.toThrow();
      expect(await t.prisma.measurementValue.count({ where: { versionId: v.id } })).toBe(4);
    });
    it('records version creation in the audit log', async () => {
      const p = await mkProfile();
      await t.http().put(`${API}/measurement-profiles/${p.id}/versions`).set(auth(sales)).send({ baseVersion: 1, unit: 'INCH', values: SHIRT_VALUES });
      const log = await t.prisma.auditLog.findFirstOrThrow({ where: { action: 'measurement.version_created' } });
      expect(log.metadata).toMatchObject({ versionNo: 2, customerId: cust });
    });
  });

  describe('units, profile management and permissions', () => {
    it('converts for display without changing what is stored', async () => {
      const p = await mkProfile();
      const cm = (await t.http().get(`${API}/measurement-profiles/${p.id}?unit=CM`).set(auth(sales))).body.version;
      expect(cm).toMatchObject({ unit: 'CM', storedUnit: 'INCH', converted: true });
      expect(cm.values.find((v: { key: string }) => v.key === 'chest').value).toBe(96.52);
      expect((await t.http().get(`${API}/measurement-profiles/${p.id}?unit=FEET`).set(auth(sales))).status).toBe(400);
      expect((await t.prisma.measurementValue.findFirstOrThrow({ where: { fieldKey: 'chest' } })).value.toString()).toBe('38');
    });
    it('renames, deactivates (clearing default) and reactivates; inactive profiles cannot be revised or made default', async () => {
      const p = await mkProfile({ name: 'Old name' });
      expect((await t.http().patch(`${API}/measurement-profiles/${p.id}`).set(auth(sales)).send({ name: 'New name' })).body.name).toBe('New name');
      const off = await t.http().patch(`${API}/measurement-profiles/${p.id}`).set(auth(sales)).send({ isActive: false });
      expect(off.body).toMatchObject({ isActive: false, isDefault: false });
      expect((await t.http().get(`${API}/customers/${cust}/measurements`).set(auth(sales))).body).toHaveLength(0);
      expect((await t.http().get(`${API}/customers/${cust}/measurements?includeInactive=true`).set(auth(sales))).body).toHaveLength(1);
      expect((await t.http().patch(`${API}/measurement-profiles/${p.id}`).set(auth(sales)).send({ isDefault: true })).status).toBe(400);
      expect((await t.http().put(`${API}/measurement-profiles/${p.id}/versions`).set(auth(sales)).send({ baseVersion: 1, unit: 'INCH', values: SHIRT_VALUES })).status).toBe(409);
      expect((await t.http().patch(`${API}/measurement-profiles/${p.id}`).set(auth(sales)).send({ garmentType: 'PANT' })).status).toBe(400);
    });
    it('role matrix: tailors read only; cashiers see nothing; sales and managers write', async () => {
      const p = await mkProfile();
      const tailor = await w.tok('tailorA'); const cashier = await w.tok('cashA');
      expect((await t.http().get(`${API}/measurement-profiles/${p.id}`).set(auth(tailor))).status).toBe(200);
      expect((await t.http().get(`${API}/measurement-profiles/${p.id}/print`).set(auth(tailor))).status).toBe(200);
      expect((await post(cust, shirt({ name: 'by tailor' }), tailor)).status).toBe(403);
      expect((await t.http().put(`${API}/measurement-profiles/${p.id}/versions`).set(auth(tailor)).send({ baseVersion: 1, unit: 'INCH', values: SHIRT_VALUES })).status).toBe(403);
      expect((await t.http().patch(`${API}/measurement-profiles/${p.id}`).set(auth(tailor)).send({ name: 'hack' })).status).toBe(403);
      for (const u of [`/measurement-profiles/${p.id}`, `/customers/${cust}/measurements`, `/measurement-templates`]) expect((await t.http().get(`${API}${u}`).set(auth(cashier))).status).toBe(403);
      expect((await post(cust, shirt({ name: 'by manager' }), await w.tok('bmA'))).status).toBe(201);
      expect((await t.http().get(`${API}/measurement-profiles/${p.id}`)).status).toBe(401);
    });
    it('profiles of another company cannot be read, revised or printed', async () => {
      const other = await t.prisma.company.create({ data: { name: 'Other' } });
      const ob = await t.prisma.branch.create({ data: { companyId: other.id, code: 'OTH', name: 'O' } });
      const fc = await t.prisma.customer.create({ data: { companyId: other.id, branchId: ob.id, customerCode: 'C-000001', fullName: 'F', mobile: w.mob(9), gender: 'MALE' } });
      const fp = await t.prisma.measurementProfile.create({ data: { companyId: other.id, customerId: fc.id, garmentType: 'SHIRT', name: 'x', currentVersion: 1 } });
      for (const u of [`/measurement-profiles/${fp.id}`, `/measurement-profiles/${fp.id}/versions`, `/measurement-profiles/${fp.id}/print`])
        expect((await t.http().get(`${API}${u}`).set(auth(w.owner))).status).toBe(404);
      expect((await t.http().put(`${API}/measurement-profiles/${fp.id}/versions`).set(auth(w.owner)).send({ baseVersion: 1, unit: 'INCH', values: SHIRT_VALUES })).status).toBe(404);
    });
  });

  describe('printing', () => {
    it('renders a printable HTML sheet with a locked-down content policy', async () => {
      const p = await mkProfile();
      const r = await t.http().get(`${API}/measurement-profiles/${p.id}/print`).set(auth(sales));
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toMatch(/text\/html/);
      expect(r.headers['content-security-policy']).toContain("default-src 'none'");
      expect(r.text).toContain('Sita Sharma'); expect(r.text).toContain('C-000001'); expect(r.text).toContain('Demo Tailors Pvt Ltd'); expect(r.text).toContain('Chest');
      expect(r.text).not.toContain(w.mob(1));
      expect((await t.http().get(`${API}/measurement-profiles/${p.id}/print?unit=CM`).set(auth(sales))).text).toContain('96.52');
      expect((await t.http().get(`${API}/measurement-profiles/${p.id}/print?version=7`).set(auth(sales))).status).toBe(404);
    });
    it('escapes every user-controlled value (stored XSS in profile name, customer name, labels and notes)', async () => {
      const xss = '<script>alert(1)</script>';
      await t.http().patch(`${API}/customers/${cust}`).set(auth(w.owner)).send({ fullName: `Evil ${xss}` });
      const p = await post(cust, shirt({ name: `Name ${xss}`, notes: `Note ${xss}`, values: [...SHIRT_VALUES, { label: `Lbl ${xss}`, value: 3 }] }));
      expect(p.status).toBe(201);
      const html = (await t.http().get(`${API}/measurement-profiles/${p.body.id}/print`).set(auth(sales))).text;
      expect(html).not.toContain('<script>alert');
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    });
  });
});
