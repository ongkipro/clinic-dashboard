// Rows that serve a short check and are then only weight (0460): the count of patient searches older than 30 days, sign-in rows a day after they ended.
// DEL-2 `job` surface, on the clinic_executor login. Histories, events, the audit log and idempotency records are never touched.
import type pg from "pg";

const PER_CALL = 5_000; // of each kind, so that no lock is held long

export async function clearShortLived(executor: pg.Pool): Promise<number> {
  let all = 0;
  for (let calls = 0; calls < 200; calls++) {
    const { rows } = await executor.query<{ n: number }>(`select short_lived_clear($1) as n`, [PER_CALL]);
    all += rows[0].n;
    if (rows[0].n < PER_CALL) break; // no kind was full: nothing is left
  }
  return all;
}
