import { PW, TestCtx, API, auth, login, resetDb, setupCompany } from './helpers';
import { hashPassword } from '../src/common/password';

export interface World {
  companyId: string; owner: string; A: string; B: string; ids: Record<string, string>;
  tok: (key: string) => Promise<string>; mob: (n: number) => string;
}
let hashP: Promise<string> | undefined;
/** Fresh company with two branches and one staff user per role of interest (created directly for speed). */
export async function seedWorld(t: TestCtx): Promise<World> {
  await resetDb(t.prisma);
  const setup = await setupCompany(t);
  const companyId: string = setup.body.companyId;
  const owner = (await login(t, 'owner@tailor.test')).access;
  const mk = (code: string, name: string) => t.http().post(`${API}/branches`).set(auth(owner)).send({ code, name });
  const A = (await mk('KTM', 'Kathmandu Main')).body.id as string;
  const B = (await mk('PKR', 'Pokhara')).body.id as string;
  const hash = await (hashP ??= hashPassword(PW));
  const roles = Object.fromEntries((await t.prisma.role.findMany()).map((r) => [r.code, r.id]));
  const ids: Record<string, string> = {};
  const user = async (key: string, role: string, branchIds: string[]) => {
    const u = await t.prisma.user.create({
      data: { companyId, email: `${key.toLowerCase()}@tailor.test`, fullName: key, passwordHash: hash, roles: { create: { roleId: roles[role] } }, branchAccess: { create: branchIds.map((branchId) => ({ branchId })) } },
    });
    ids[key] = u.id;
  };
  await user('salesA', 'SALES_STAFF', [A]); await user('salesAB', 'SALES_STAFF', [A, B]); await user('cashA', 'CASHIER', [A]);
  await user('tailorA', 'TAILOR', [A]); await user('bmA', 'BRANCH_MANAGER', [A]); await user('acctA', 'ACCOUNTANT', [A]); await user('cashNone', 'CASHIER', []);
  return { companyId, owner, A, B, ids, tok: async (k) => (await login(t, `${k.toLowerCase()}@tailor.test`)).access, mob: (n) => `98${String(10000000 + n)}` };
}
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
export const SHIRT_VALUES = [{ key: 'shoulder', value: 17.5 }, { key: 'chest', value: 38 }, { key: 'sleeve', value: 25 }, { key: 'length', value: 29 }];
