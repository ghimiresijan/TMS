import { Prisma } from '@prisma/client';

/** Atomically increments and returns a named counter. Must run inside the same transaction as the record that
 *  uses the number: if that transaction rolls back, so does the increment, so numbers stay gapless and unique. */
export async function nextCounter(tx: Prisma.TransactionClient, companyId: string, scope: string, key: string): Promise<number> {
  const rows = await tx.$queryRaw<{ value: bigint }[]>`
    INSERT INTO counters (company_id, scope, key, value) VALUES (${companyId}::uuid, ${scope}, ${key}, 1)
    ON CONFLICT (company_id, scope, key) DO UPDATE SET value = counters.value + 1
    RETURNING value`;
  return Number(rows[0].value);
}
