import { BadRequestException } from '@nestjs/common';
import { assertStrongPassword, hashPassword, sha256, verifyPassword } from './password';
import { loadEnv } from '../config/env';

describe('password utils', () => {
  it('hashes with argon2id and verifies', async () => {
    const h = await hashPassword('Abcdefghi1');
    expect(h).toContain('$argon2id$');
    expect(await verifyPassword(h, 'Abcdefghi1')).toBe(true);
    expect(await verifyPassword(h, 'wrong')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
  });
  it.each(['short1A', 'alllowercase1', 'ALLUPPERCASE1', 'NoDigitsHereAtAll'])('rejects weak password %s', (p) => {
    expect(() => assertStrongPassword(p)).toThrow(BadRequestException);
  });
  it('accepts a strong password', () => expect(() => assertStrongPassword('Str0ngPassw0rd')).not.toThrow());
  it('sha256 is deterministic', () => expect(sha256('a')).toBe(sha256('a')));
});

describe('loadEnv', () => {
  const base = { DATABASE_URL: 'postgresql://x', JWT_SECRET: 'x'.repeat(40) };
  it('requires DATABASE_URL and JWT_SECRET', () => expect(() => loadEnv({})).toThrow(/DATABASE_URL/));
  it('rejects short JWT secret', () => expect(() => loadEnv({ ...base, JWT_SECRET: 'short' })).toThrow(/32/));
  it('rejects placeholder secret in production', () =>
    expect(() => loadEnv({ ...base, JWT_SECRET: 'CHANGE_ME'.padEnd(40, 'x'), NODE_ENV: 'production' })).toThrow(/placeholder/));
  it('parses defaults', () => expect(loadEnv(base)).toMatchObject({ port: 4000, accessTtlSeconds: 900, refreshTtlDays: 14 }));
});
