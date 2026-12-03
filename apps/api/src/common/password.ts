import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'crypto';
import { BadRequestException } from '@nestjs/common';

export const hashPassword = (p: string) => argon2.hash(p, { type: argon2.argon2id });
export const verifyPassword = (hash: string, p: string) => argon2.verify(hash, p).catch(() => false);
export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
export const newOpaqueToken = () => randomBytes(32).toString('hex');

/** Policy: 10–128 chars with upper, lower and a digit. */
export function assertStrongPassword(p: string) {
  const problems: string[] = [];
  if (p.length < 10) problems.push('at least 10 characters');
  if (p.length > 128) problems.push('at most 128 characters');
  if (!/[a-z]/.test(p)) problems.push('a lowercase letter');
  if (!/[A-Z]/.test(p)) problems.push('an uppercase letter');
  if (!/[0-9]/.test(p)) problems.push('a digit');
  if (problems.length) throw new BadRequestException(`Password must contain ${problems.join(', ')}`);
}
// Real argon2id hash computed once, used to equalise timing when the user does not exist.
let dummy: Promise<string> | undefined;
export const dummyHash = () => (dummy ??= hashPassword('timing-equaliser-Password1'));
