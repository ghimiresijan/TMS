import { PrismaClient } from '@prisma/client';

export const PERMISSIONS: Record<string, string> = {
  'company:read': 'View company profile',
  'company:update': 'Edit company profile',
  'user:read': 'View users',
  'user:create': 'Create users',
  'user:update': 'Edit / deactivate users',
  'user:assign_role': 'Assign roles to users',
  'user:assign_branch': 'Assign users to branches',
  'customer:read': 'View customers',
  'customer:create': 'Register customers',
  'customer:update': 'Edit / deactivate customers and addresses',
  'customer:loyalty_adjust': 'Adjust customer loyalty points manually',
  'measurement:read': 'View measurements',
  'measurement:write': 'Create and revise measurements',
  'measurement:template_manage': 'Manage measurement templates',
  'design:read': 'View customer design images',
  'design:write': 'Upload / delete customer design images',
  'role:read': 'View roles and permissions',
  'branch:read': 'View branches',
  'branch:create': 'Create branches',
  'branch:update': 'Edit branches and assign branch managers',
  'branch:activate': 'Activate / deactivate branches',
  'audit:read': 'View audit logs',
};

export const SUPER_ADMIN = 'SUPER_ADMIN';

export const ROLES: { code: string; name: string; permissions: string[] | '*'; allBranches?: boolean }[] = [
  { code: SUPER_ADMIN, name: 'Super Admin', permissions: '*', allBranches: true },
  { code: 'HEAD_OFFICE_ADMIN', name: 'Head Office Admin', permissions: '*', allBranches: true },
  { code: 'BRANCH_MANAGER', name: 'Branch Manager', permissions: ['user:read', 'role:read', 'branch:read', 'user:assign_branch', 'customer:read', 'customer:create', 'customer:update', 'customer:loyalty_adjust', 'measurement:read', 'measurement:write', 'design:read', 'design:write'] },
  { code: 'ACCOUNTANT', name: 'Accountant', permissions: ['customer:read'] },
  { code: 'CASHIER', name: 'Cashier', permissions: ['customer:read', 'customer:create'] },
  { code: 'INVENTORY_MANAGER', name: 'Inventory Manager', permissions: [] },
  { code: 'SALES_STAFF', name: 'Sales Staff', permissions: ['customer:read', 'customer:create', 'customer:update', 'measurement:read', 'measurement:write', 'design:read', 'design:write'] },
  { code: 'TAILOR', name: 'Tailor', permissions: ['measurement:read', 'design:read'] },
  { code: 'CUTTING_STAFF', name: 'Cutting Staff', permissions: ['measurement:read', 'design:read'] },
  { code: 'DELIVERY_STAFF', name: 'Delivery Staff', permissions: [] },
  { code: 'HR_MANAGER', name: 'HR Manager', permissions: ['user:read'] },
];

/** Idempotent: safe to run on every deploy and during company setup. */
export async function ensureRbac(db: Pick<PrismaClient, 'permission' | 'role' | 'rolePermission'>) {
  for (const [code, description] of Object.entries(PERMISSIONS))
    await db.permission.upsert({ where: { code }, update: { description }, create: { code, description } });
  const perms = await db.permission.findMany();
  for (const r of ROLES) {
    const role = await db.role.upsert({ where: { code: r.code }, update: { name: r.name, allBranches: !!r.allBranches }, create: { code: r.code, name: r.name, allBranches: !!r.allBranches } });
    const wanted = r.permissions === '*' ? perms : perms.filter((p) => r.permissions.includes(p.code));
    for (const p of wanted)
      await db.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: p.id } },
        update: {}, create: { roleId: role.id, permissionId: p.id },
      });
  }
}
