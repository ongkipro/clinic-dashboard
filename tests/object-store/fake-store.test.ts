// HYG-AUDIT-53 round 3: the object-store adapters, wiring and expiry purge against the real PostgreSQL migrations with an in-memory
// ObjectStore, so CI (no docker) covers them; the MinIO suites (RUN_S3) prove the same against a real S3 server. Synthetic data only.
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CommandError } from "../../src/lib/command";
import type { KekRing } from "../../src/lib/keys/envelope";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { setConfiguredObjectsForTests } from "../../src/lib/object-store";
import { type ObjectStore, ObjectStoreError } from "../../src/lib/object-store/client";
import { sealObject } from "../../src/lib/object-store/crypt";
import { addMedia, issueToken, redeemToken } from "../../src/modules/clinical/media/media";
import { mediaObjectKey } from "../../src/modules/clinical/media/store";
import { ExportRuleError, unzipStore } from "../../src/modules/export/export";
import { dbExportStore, exportObjectKey } from "../../src/modules/export/store";
import { releaseTenantExport, requestTenantExport } from "../../src/modules/export/tenant.export";
import { PURGE_BOUNDS, resetExportPurgeBackoffForTests, runExportExpireBatch, runExportWorkerOnce } from "../../src/workers/export";
import { parseWorkerConfig, runWorkerCycle } from "../../src/workers/runner";
import { type P, png, type T, world, type World } from "../clinical/media-world";
import { stepUpForTests } from "../support/step-up";

// In-memory S3: copies on put/get; `failDelete` makes DELETE of the named keys fail (403, as a bucket policy without DeleteObject).
function memoryStore() {
  const objects = new Map<string, Buffer>();
  const failDelete = new Set<string>();
  const deletes: string[] = [];
  const os: ObjectStore = {
    async put(k, b) { objects.set(k, Buffer.from(b)); },
    async get(k, max = Number.MAX_SAFE_INTEGER) {
      const b = objects.get(k);
      if (b && b.length > max) throw new ObjectStoreError("get_too_large", 200);
      return b ? Buffer.from(b) : null;
    },
    async head(k) { const b = objects.get(k); return b ? { size: b.length } : null; },
    async delete(k) {
      deletes.push(k);
      if (failDelete.has(k)) throw new ObjectStoreError("delete", 403);
      objects.delete(k);
    },
    async list() { return { objects: [], next: null }; }, // the orphan GC has its own suite (object-gc.test.ts)
  };
  return { os, objects, failDelete, deletes };
}

const ring: KekRing = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const key = () => crypto.randomUUID();
const codeOf = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof ExportRuleError ? `${e.code}:${e.reason}` : e instanceof CommandError ? `${e.code}${(e as { reason?: string }).reason ? `:${(e as { reason?: string }).reason}` : ""}` : `raw:${(e as Error).message}`));

let w: World;
let A: T; let B: T;
let DOC: P; let BDOC: P; let FO: P;
const mem = memoryStore();

beforeAll(async () => {
  w = await world();
  A = await w.tenant();
  B = await w.tenant();
  DOC = await w.person(A, "doctor", A.b1);
  FO = await w.person(A, "fo_cashier", A.b1);
  BDOC = await w.person(B, "doctor", B.b1);
  setConfiguredObjectsForTests({ os: mem.os, ring });
  setKekRingForTests(ring);
}, 300_000);
afterAll(async () => {
  setConfiguredObjectsForTests(undefined);
  setKekRingForTests(undefined);
  await w?.close();
});

describe("media through the configured store (no explicit store argument)", () => {
  it("round-trips encrypted, refuses another tenant's object, a tampered object and other bytes", async () => {
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const img = png(1200, 900, 40);
    const { mediaId, objectKey } = await w.as(DOC, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "depan", fileName: "f.png", bytes: img }));
    expect(objectKey).toBe(mediaObjectKey(A.tenantId, sha(img)));
    expect(mem.objects.get(objectKey)!.includes(img)).toBe(false);
    const open = async () => {
      const t = await w.as(DOC, (db) => issueToken(db, key(), mediaId, "view", 60));
      return codeOf(w.as(DOC, (db) => redeemToken(db, t.token)));
    };
    expect(await open()).toBe("ok");
    const original = mem.objects.get(objectKey)!;
    const pb = await w.patient(B);
    const vb = await w.visit(B, pb);
    const other = png(1200, 900, 41);
    const { objectKey: kb } = await w.as(BDOC, (db) => addMedia(db, key(), { visitId: vb, kind: "photo", angle: "depan", fileName: "b.png", bytes: other }));
    mem.objects.set(objectKey, mem.objects.get(kb)!);
    expect(await open()).toBe("ERR_NOT_FOUND");
    const t = Buffer.from(original); t[t.length - 1] ^= 1;
    mem.objects.set(objectKey, t);
    expect(await open()).toBe("ERR_NOT_FOUND");
    mem.objects.set(objectKey, sealObject(ring, objectKey, png(1200, 900, 42)));
    expect(await open()).toBe("ERR_NOT_FOUND:integrity");
    mem.objects.set(objectKey, original);
    expect(await open()).toBe("ok");
  });

  it("a refused uploader writes nothing to the bucket (registration authorises before the upload)", async () => {
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const img = png(640, 480, 43);
    expect(await codeOf(w.as(FO, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "depan", fileName: "x.png", bytes: img })))).toMatch(/^ERR_FORBIDDEN/);
    expect(mem.objects.has(mediaObjectKey(A.tenantId, sha(img)))).toBe(false);
  });
});

describe("key layout (RESEARCH-VALIDATION-W14: lifecycle rule scoped to exports/)", () => {
  it("export objects live under their own top-level exports/ prefix, still tenant-scoped; clinical media never does", () => {
    const k = exportObjectKey({ tenantId: "t-1", exportId: "e-1", generation: 2, path: "pasien.csv" });
    expect(k).toBe("exports/tenants/t-1/e-1/g2/pasien.csv");
    expect(k.startsWith("tenants/")).toBe(false);
  });
});

describe("exports through the configured store and the expiry purge", () => {
  const expire = async (id: string) => {
    // One timestamp: tenant_exports_check requires expires_at = completed_at + 24 h exactly.
    await w.h.admin.query(`alter table tenant_exports disable trigger tenant_exports_guard`);
    await w.h.admin.query(`update tenant_exports e set completed_at = t.c - interval '25 hours', expires_at = t.c - interval '1 hour'
                             from (select clock_timestamp() as c) t where e.id = $1`, [id]);
    await w.h.admin.query(`alter table tenant_exports enable always trigger tenant_exports_guard`);
  };
  const fileKeys = async (id: string) => ((await w.h.admin.query(`select tenant_id, export_id, generation, path from tenant_export_files where export_id = $1 order by path`, [id])).rows as
    { tenant_id: string; export_id: string; generation: number; path: string }[]).map((f) => exportObjectKey({ tenantId: f.tenant_id, exportId: f.export_id, generation: f.generation, path: f.path }));

  it("the worker exports object-store media and release returns them; one failing delete does not stop the others and is retried later", async () => {
    const C = await w.tenant();
    const cdoc = await w.person(C, "doctor", C.b1);
    const cown = await w.person(C, "owner");
    const p = await w.patient(C);
    const v = await w.visit(C, p);
    const img = png(800, 600, 44);
    await w.as(cdoc, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "depan", fileName: "c.png", bytes: img }));
    const proof = stepUpForTests();
    const id = (await w.as(cown, (db) => requestTenantExport(db, `fake-${key()}`, proof))).id;
    expect(await runExportWorkerOnce(w.app)).toMatchObject({ kind: "ready", exportId: id });
    const zip = unzipStore((await releaseTenantExport(w.app, await w.context(cown), id, proof)).zip);
    const media = [...zip.entries()].filter(([path]) => path.startsWith("media/"));
    expect(media.map(([, b]) => Buffer.from(b).equals(img))).toEqual([true]);

    // A database-store export of another tenant: purged rows with null bytes are not bucket objects (never counted or deleted).
    const D = await w.tenant();
    const down = await w.person(D, "owner");
    const did = (await w.as(down, (db) => requestTenantExport(db, `fake-db-${key()}`, proof))).id;
    expect(await runExportWorkerOnce(w.app, { store: dbExportStore })).toMatchObject({ kind: "ready", exportId: did });

    const keys = await fileKeys(id);
    expect(keys.length).toBeGreaterThan(2);
    for (const k of keys) expect(mem.objects.has(k)).toBe(true);
    await expire(id);
    await expire(did);
    const bad = keys[0];
    mem.failDelete.add(bad);
    const errors: unknown[][] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => { errors.push(a); });
    try {
      const r1 = await runExportExpireBatch(w.app); // resolves: a failed delete never fails the maintenance job
      expect(r1).toMatchObject({ expiredReady: 2, deletedObjects: keys.length - 1, failedObjectDeletes: 1 });
    } finally {
      spy.mockRestore();
    }
    expect(mem.objects.has(bad)).toBe(true);
    for (const k of keys.slice(1)) expect(mem.objects.has(k)).toBe(false);
    expect(mem.deletes.every((k) => k.startsWith(`exports/tenants/${C.tenantId}/${id}/`))).toBe(true); // never D's (database) rows
    // One log line: a count and a code, no key, path, tenant or export id.
    expect(errors).toHaveLength(1);
    expect(JSON.stringify(errors)).toContain("object_store_403");
    for (const s of [bad, C.tenantId, id, "tenants/"]) expect(JSON.stringify(errors)).not.toContain(s);

    // Still failing: retried, still not fatal. Then the bucket allows it: deleted and marked; then nothing is due (idempotent).
    mem.deletes.length = 0;
    expect(await runExportExpireBatch(w.app)).toMatchObject({ deletedObjects: 0, failedObjectDeletes: 1 });
    expect(mem.deletes).toEqual([bad]);
    mem.failDelete.delete(bad);
    expect(await runExportExpireBatch(w.app)).toMatchObject({ deletedObjects: 1, failedObjectDeletes: 0 });
    expect(mem.objects.has(bad)).toBe(false);
    mem.deletes.length = 0;
    expect(await runExportExpireBatch(w.app)).toMatchObject({ deletedObjects: 0, failedObjectDeletes: 0 });
    expect(mem.deletes).toEqual([]);
    const marks = (await w.h.admin.query(`select count(*) filter (where object_deleted_at is not null)::int as done, count(*)::int as n from tenant_export_files where export_id = $1`, [id])).rows[0];
    expect(marks.done).toBe(marks.n);
    expect((await w.h.admin.query(`select count(*)::int as n from tenant_export_files where export_id = $1 and (in_object_store or object_deleted_at is not null)`, [did])).rows[0].n).toBe(0);
  });

  it("a failing row goes behind never-failed rows, so it cannot starve the queue", async () => {
    const E = await w.tenant();
    const eown = await w.person(E, "owner");
    const proof = stepUpForTests();
    const id = (await w.as(eown, (db) => requestTenantExport(db, `fake-starve-${key()}`, proof))).id;
    expect(await runExportWorkerOnce(w.app)).toMatchObject({ kind: "ready", exportId: id });
    const keys = await fileKeys(id);
    await expire(id);
    for (const k of keys.slice(0, 2)) mem.failDelete.add(k);
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // A 403 is a per-key refusal: the pass goes on (no back-off); the two failing rows are tried, the rest deleted.
      await runExportExpireBatch(w.app, { limit: 1 });
      mem.deletes.length = 0;
      await w.h.admin.query(`update tenant_export_files set object_deleted_at = null, object_delete_failed_at = null where export_id = $1 and path = $2`,
        [id, (await w.h.admin.query(`select path from tenant_export_files where export_id = $1 and object_deleted_at is not null order by path limit 1`, [id])).rows[0].path]);
      await runExportExpireBatch(w.app, { limit: 1 });
      expect(mem.deletes[0].startsWith(`exports/tenants/${E.tenantId}/${id}/`)).toBe(true);
      expect(keys.slice(0, 2)).not.toContain(mem.deletes[0]); // the never-failed row comes first
    } finally {
      vi.restoreAllMocks();
      mem.failDelete.clear();
    }
  });

  it("a bucket outage: the delete pass ends within its bounds, the other jobs still run, and later ticks back off without waiting", async () => {
    const F = await w.tenant();
    const fown = await w.person(F, "owner");
    const proof = stepUpForTests();
    const id = (await w.as(fown, (db) => requestTenantExport(db, `fake-outage-${key()}`, proof))).id;
    expect(await runExportWorkerOnce(w.app)).toMatchObject({ kind: "ready", exportId: id });
    await expire(id);
    const due = (await fileKeys(id)).length;
    expect(due).toBeGreaterThan(2);

    // A store whose DELETE never settles and ignores its timeout (a blackholed endpoint): only the pass deadline can end it.
    let calls = 0;
    const hanging: ObjectStore = { ...mem.os, delete: () => { calls++; return new Promise<void>(() => {}); } };
    setConfiguredObjectsForTests({ os: hanging, ring });
    resetExportPurgeBackoffForTests();
    const errors: unknown[][] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => { errors.push(a); });
    try {
      const cfg = parseWorkerConfig({ WORKER_ONCE: "1", WORKER_HEARTBEAT_FILE: "" });
      const state = { tick: 0, lastMaintenanceAt: 0, lastDailyAt: 0 };
      const t0 = Date.now();
      const s1 = await runWorkerCycle(w.app, cfg, state);
      const took = Date.now() - t0;
      expect(took).toBeLessThan(PURGE_BOUNDS.callTimeoutMs + 5_000); // one call's timeout, not hours
      expect(calls).toBe(1); // the first transport failure ends the pass
      expect(s1).toMatchObject({ maintenanceRan: true, maintenanceOk: true, fastOk: true });
      expect(s1.errors.filter((e) => e.job === "export.expire")).toEqual([]);
      expect(JSON.stringify(errors)).toContain("object_store_timeout");
      for (const x of [id, F.tenantId, "tenants/"]) expect(JSON.stringify(errors)).not.toContain(x);

      // The loop is not held: a new export queued now is built on the next tick, and the forced maintenance skips the pass (back-off).
      const G = await w.tenant();
      const gown = await w.person(G, "owner");
      const gid = (await w.as(gown, (db) => requestTenantExport(db, `fake-outage-g-${key()}`, proof))).id;
      const t1 = Date.now();
      const s2 = await runWorkerCycle(w.app, cfg, { ...state, forceAll: true });
      expect(Date.now() - t1).toBeLessThan(5_000);
      expect(s2).toMatchObject({ exportsProcessed: 1, maintenanceOk: true });
      expect((await w.h.admin.query(`select state from tenant_exports where id = $1`, [gid])).rows[0].state).toBe("ready");
      expect(calls).toBe(1);
      expect(await runExportExpireBatch(w.app)).toMatchObject({ objectPurgeSkipped: true, deletedObjects: 0 });

      // A fast-failing endpoint (network error): one call, then back-off. When the back-off is over and the bucket answers, the rest
      // is deleted (idempotent; the row that failed is retried).
      resetExportPurgeBackoffForTests();
      let failing = 0;
      setConfiguredObjectsForTests({ os: { ...mem.os, delete: async () => { failing++; throw new ObjectStoreError("delete", null); } }, ring });
      expect(await runExportExpireBatch(w.app)).toMatchObject({ deletedObjects: 0, failedObjectDeletes: 1, objectPurgeSkipped: false });
      expect(failing).toBe(1);
      expect(await runExportExpireBatch(w.app)).toMatchObject({ objectPurgeSkipped: true });
      resetExportPurgeBackoffForTests();
      setConfiguredObjectsForTests({ os: mem.os, ring });
      const r = await runExportExpireBatch(w.app); // also retries the earlier test's failed rows (2), now that the bucket answers
      expect(r).toMatchObject({ failedObjectDeletes: 0 });
      expect(r.deletedObjects).toBeGreaterThanOrEqual(due);
      for (const k of await fileKeys(id)) expect(mem.objects.has(k)).toBe(false);
    } finally {
      spy.mockRestore();
      setConfiguredObjectsForTests({ os: mem.os, ring });
      resetExportPurgeBackoffForTests();
    }
  }, 60_000);

  it("the pass stops at its object cap and its wall-clock budget; the rest is left for later ticks", async () => {
    const H = await w.tenant();
    const hown = await w.person(H, "owner");
    const id = (await w.as(hown, (db) => requestTenantExport(db, `fake-cap-${key()}`, stepUpForTests()))).id;
    expect(await runExportWorkerOnce(w.app)).toMatchObject({ kind: "ready", exportId: id });
    await expire(id);
    const due = (await fileKeys(id)).length;
    expect(await runExportExpireBatch(w.app, { purge: { maxObjects: 2 } })).toMatchObject({ deletedObjects: 2 });
    // Budget: a clock that jumps past the budget after the first delete.
    let t = 0;
    expect(await runExportExpireBatch(w.app, { purge: { now: () => (t += 6_000) } })).toMatchObject({ deletedObjects: 1, failedObjectDeletes: 0 });
    expect(await runExportExpireBatch(w.app)).toMatchObject({ deletedObjects: due - 3 });
  });
});

