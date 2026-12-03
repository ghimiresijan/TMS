import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ensureRbac } from '../src/rbac/catalog';

async function main() {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  await ensureRbac(db);
  console.log('Roles and permissions seeded');
  await db.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
