// The audit log's daily check and copy (SEC-5, DEC-013; 0459). DEL-2 `job` surface (src/workers/**), on the clinic_executor login.
// Every clinic's chain is checked once a day; the outcome stands in Kesehatan Sistem and at the clinic (audit_broken), and /api/health/worker sends the
// alert. The copy goes to AUDIT_COPY_BUCKET, a bucket of its own at the provider of OBJECT_STORE_* (deploy/object-storage.md: with Object Lock, which the
// bucket of photos and exports cannot have). Without the name there is no copy, only the check.
import type pg from "pg";
import { TenantJobError } from "../lib/each-tenant";
import { logFailure } from "../lib/log";
import { type ConfiguredObjects, configuredObjects } from "../lib/object-store";
import { createObjectStore } from "../lib/object-store/client";
import { auditCopyBucket, objectStoreConfig } from "../lib/object-store/config";
import { sealObject } from "../lib/object-store/crypt";
import { AuditChainBrokenError, type CopyResult, dailyCopy, type WormStore } from "../modules/audit/audit";

const COPY_KEY = /-([0-9]+)-([0-9a-f]{64})\.ndjson$/;

// Create-only (If-None-Match: *), sealed like every object of a clinic. The anchors are read from the names, so a day's check needs no download.
export function auditCopyStore({ os, ring }: ConfiguredObjects): WormStore {
  return {
    put: (key, body) => os.put(key, sealObject(ring, key, body), "application/octet-stream", { createOnly: true }),
    async anchors(tenantId) {
      const out: { seq: number; hash: string; key: string }[] = [];
      let token: string | null = null;
      do {
        const page = await os.list(`audit/${tenantId}/`, { token });
        for (const { key } of page.objects) {
          const m = COPY_KEY.exec(key);
          if (m) out.push({ seq: Number(m[1]), hash: m[2], key });
        }
        token = page.next;
      } while (token);
      return out.sort((a, b) => a.seq - b.seq);
    },
  };
}

function configuredCopyStore(): WormStore | null {
  const bucket = auditCopyBucket();
  if (!bucket) return null;
  return auditCopyStore({ os: createObjectStore({ ...objectStoreConfig()!, bucket }), ring: configuredObjects()!.ring });
}

export async function runAuditCheck(executor: pg.Pool, store: WormStore | null = configuredCopyStore(), now = new Date()): Promise<CopyResult[]> {
  try {
    return await dailyCopy(executor, store, now.toISOString().replace(/[-:]|\.\d{3}/g, ""), true);
  } catch (e) {
    if (!(e instanceof AuditChainBrokenError)) throw e;
    // A broken chain stands in the database and in Kesehatan until somebody looks into it: no failed job, which would repeat it every tick.
    for (const b of e.broken) console.error("audit: chain broken", { tenant: b.tenantId, seq: b.brokenSeq });
    for (const f of e.failedCopies) logFailure("audit: copy failed", f.error, { tenant: f.tenantId });
    if (e.failedCopies.length) throw new TenantJobError("audit.check", e.failedCopies.map((f) => ({ tenantId: f.tenantId, code: "copy_failed" })));
    return [];
  }
}
