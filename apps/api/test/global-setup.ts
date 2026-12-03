import { Client } from 'pg';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

/** Recreates a clean test database and applies every migration in order. */
export default async function globalSetup() {
  const target = new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://tailor:tailor_dev_pw@localhost:5432/tailor_erp_test');
  const dbName = target.pathname.slice(1);
  const admin = new URL(target.toString()); admin.pathname = '/postgres';
  const a = new Client({ connectionString: admin.toString() });
  await a.connect();
  await a.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await a.query(`CREATE DATABASE "${dbName}"`);
  await a.end();
  const c = new Client({ connectionString: target.toString() });
  await c.connect();
  const dir = join(__dirname, '..', 'prisma', 'migrations');
  for (const m of readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort())
    await c.query(readFileSync(join(dir, m, 'migration.sql'), 'utf8'));
  await c.end();
}
