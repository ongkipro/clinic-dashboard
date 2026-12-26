// Impor Data Awal: the server-only executor side (C-28; DEC-133). The clinic_executor pool is opened only here,
// from EXECUTOR_DATABASE_URL (configuration, ARCH-9), and checked to be a clinic_executor login before first use;
// the tenant data key that seals staged rows is read through the Owner's app context.
import "server-only";
import pg from "pg";
import { KeyError, unwrapDek } from "../../../../lib/keys/envelope";
import { EncryptionUnavailableError, ensureTenantKeys, kekRing, tenantKeys } from "../../../../lib/keys/runtime";
import { onePool, withoutRows } from "../../../../db/rls/pool";
import { assertExecutorRole } from "../../../../modules/import";

export class ExecutorUnavailableError extends Error {}

let pool: Promise<pg.Pool> | undefined;
export function executorPool(): Promise<pg.Pool> {
  const url = process.env.EXECUTOR_DATABASE_URL;
  if (!url) return Promise.reject(new ExecutorUnavailableError("EXECUTOR_DATABASE_URL is required"));
  const config = { connectionString: url, max: 2 };
  pool ??= onePool("import-executor", config, async () => {
    const p = withoutRows(new pg.Pool(config));
    p.on("error", (e) => console.error("executor pool: idle client error", { code: (e as { code?: string }).code }));
    try {
      await assertExecutorRole(p);
      return p;
    } catch (e) {
      await p.end();
      throw e;
    }
  }).catch((e) => {
    pool = undefined;
    throw e;
  });
  return pool;
}

// The tenant's current data key (unwrapped with the KEK ring). Without a KEK ring nothing is sealed (refused).
// lazy: apply uses the current key version; a DEK rotation between staging and apply makes apply refuse
// (ERR_INVALID_CIPHERTEXT) and the batch is staged again. Upgrade: pass keys.byVersion per staged row.
export async function importDek(db: pg.ClientBase, tenantId: string): Promise<{ dek: Buffer; version: number }> {
  const ring = kekRing();
  if (!ring) throw new EncryptionUnavailableError();
  const keys = (await tenantKeys(db, tenantId)) ?? (await ensureTenantKeys(db, ring, tenantId));
  if (!keys.current) throw new KeyError("tenant data key missing");
  return { dek: unwrapDek(ring, keys.current), version: keys.current.version };
}
