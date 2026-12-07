// HYG-AUDIT-78 (R3): the orphan-object GC against the real PostgreSQL migrations (0183) with an in-memory ObjectStore that lists.
// object_gc_unreferenced: referenced kept, unreferenced returned, per tenant (tenant A's key is never kept by tenant B's row), unknown
// tenants kept, an upload in flight kept, malformed keys / bound contexts / autocommit refused. runObjectGc: old orphans deleted,
// young objects, referenced objects, exports/ and unknown shapes kept; a reference-check failure deletes nothing; caps and back-off
// honoured. Synthetic data only.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { KekRing } from "../../src/lib/keys/envelope";
import { type ObjectStore, ObjectStoreError } from "../../src/lib/object-store/client";
import { addMedia } from "../../src/modules/clinical/media/media";
import { mediaObjectKey, objectMediaStore } from "../../src/modules/clinical/media/store";
import { OBJECT_GC_MIN_AGE_MS, resetObjectGcForTests, runObjectGc } from "../../src/workers/object-gc";
import { type P, png, type T, world, type World } from "../clinical/media-world";

const DAY = OBJECT_GC_MIN_AGE_MS;
const ring: KekRing = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const rnd = () => randomBytes(32).toString("hex");
const pub = (t: string, s: string) => `tenants/${t}/public-media/${s}`;

// In-memory S3 with LastModified and ListObjectsV2 paging (lexicographic, the token is the last key returned).
function memoryStore() {
  const objects = new Map<string, { b: Buffer; at: Date }>();
  const deletes: string[] = [];
  let failList = false;
  let failDelete = false;
  let hangDelete = false;
  const os: ObjectStore = {
    async put(k, b) { objects.set(k, { b: Buffer.from(b), at: new Date() }); },
    async get(k) { const o = objects.get(k); return o ? Buffer.from(o.b) : null; },
    async head(k) { const o = objects.get(k); return o ? { size: o.b.length } : null; },
    async delete(k) {
      if (failDelete) throw new ObjectStoreError("delete", 403);
      if (hangDelete) return new Promise<void>(() => {}); // never answers: the worker abandons it
      deletes.push(k);
      objects.delete(k);
    },
    async list(prefix, o = {}) {
      if (failList) throw new ObjectStoreError("list", 503);
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix) && (!o.token || k > o.token)).sort();
      const n = o.maxKeys ?? 1000;
      const take = keys.slice(0, n);
      return { objects: take.map((k) => ({ key: k, lastModified: objects.get(k)!.at })), next: keys.length > n ? take[take.length - 1] : null };
    },
  };
  const seed = (k: string, ageMs: number) => objects.set(k, { b: Buffer.from("x"), at: new Date(Date.now() - ageMs) });
  return { os, objects, deletes, seed, setFailList: (v: boolean) => { failList = v; }, setFailDelete: (v: boolean) => { failDelete = v; }, setHangDelete: (v: boolean) => { hangDelete = v; } };
}

let w: World;
let A: T; let B: T;
let DOC: P; let BDOC: P;
let refA: string; // sha of A's stored photo
let pubA: string; // sha of A's public site media row
let mem: ReturnType<typeof memoryStore>;

// object_gc_unreferenced on the unbound app pool, inside an open read committed transaction (the worker's shape).
async function unref(keys: string[], client?: pg.PoolClient): Promise<string[]> {
  const c = client ?? (await w.app.connect());
  try {
    await c.query("begin");
    const r = (await c.query<{ k: string }>(`select k from public.object_gc_unreferenced($1::text[]) as k`, [keys])).rows.map((x) => x.k);
    await c.query("rollback");
    return r;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    if (!client) c.release();
  }
}
const pgCode = (p: Promise<unknown>) => p.then(() => "ok", (e: { code?: string }) => e.code ?? "raw");

beforeAll(async () => {
  w = await world();
  A = await w.tenant();
  B = await w.tenant();
  DOC = await w.person(A, "doctor", A.b1);
  BDOC = await w.person(B, "doctor", B.b1);
  mem = memoryStore();
  const store = objectMediaStore(mem.os, ring);
  const img = png(640, 480, 91);
  const v = await w.visit(A, await w.patient(A));
  await w.as(DOC, (db) => addMedia(db, randomUUID(), { visitId: v, kind: "photo", angle: "depan", fileName: "f.png", bytes: img }, store));
  refA = sha(img);
  pubA = rnd();
  await w.h.admin.query(`insert into public_site_media (tenant_id, sha256, content_type, size_bytes, content, created_by) values ($1, $2, 'image/webp', 10, null, $3)`,
    [A.tenantId, pubA, DOC.staffId]);
}, 300_000);
afterAll(async () => {
  await w?.close();
});

describe("object_gc_unreferenced (0183)", () => {
  it("keeps keys a row of the same tenant names (either table, either prefix) and returns the rest", async () => {
    const orphan = mediaObjectKey(A.tenantId, rnd());
    const keys = [mediaObjectKey(A.tenantId, refA), pub(A.tenantId, pubA), pub(A.tenantId, refA), mediaObjectKey(A.tenantId, pubA), orphan, pub(A.tenantId, rnd())];
    const r = await unref(keys);
    expect(r).toEqual([orphan, keys[5]]);
  });

  it("is per tenant: tenant A's rows never keep tenant B's key of the same sha256 (and the reverse)", async () => {
    const bKey = mediaObjectKey(B.tenantId, refA);
    const bPub = pub(B.tenantId, pubA);
    expect(await unref([bKey, bPub])).toEqual([bKey, bPub]);
    // B stores its own copy: now B's key is kept, A's key still kept by A's row
    const img = png(320, 240, 7);
    const v = await w.visit(B, await w.patient(B));
    await w.as(BDOC, (db) => addMedia(db, randomUUID(), { visitId: v, kind: "photo", angle: "depan", fileName: "b.png", bytes: img }, objectMediaStore(mem.os, ring)));
    expect(await unref([mediaObjectKey(B.tenantId, sha(img))])).toEqual([]);
    expect(await unref([mediaObjectKey(A.tenantId, sha(img))])).toEqual([mediaObjectKey(A.tenantId, sha(img))]);
  });

  it("refuses when row security applies to its owner (every key would look unreferenced)", async () => {
    // Production and tests run it as a superuser owner (RLS never applies). Give it a non-superuser owner inside a rolled-back
    // transaction: the guard must refuse before reading anything.
    await w.h.admin.query("begin");
    try {
      await w.h.admin.query("create role gc_guard_owner nologin");
      await w.h.admin.query("alter function public.object_gc_unreferenced(text[]) owner to gc_guard_owner");
      expect(await pgCode(w.h.admin.query(`select * from public.object_gc_unreferenced($1::text[])`, [[mediaObjectKey(A.tenantId, rnd())]]))).toBe("55000");
    } finally {
      await w.h.admin.query("rollback");
    }
    expect(await unref([mediaObjectKey(A.tenantId, refA)])).toEqual([]); // restored owner: works again
  });

  it("keeps a key of a tenant this database does not know (a bucket shared by mistake is never collected)", async () => {
    expect(await unref([mediaObjectKey(randomUUID(), rnd()), pub(randomUUID(), rnd())])).toEqual([]);
  });

  it("refuses an unknown prefix or shape, more than 1000 keys, a bound tenant context and a repeatable read snapshot", async () => {
    for (const k of [`exports/tenants/${A.tenantId}/${randomUUID()}/g1/manifest.json`, `tenants/${A.tenantId}/other/${rnd()}`,
      `tenants/${A.tenantId}/clinical-media/${rnd()}/x`, `tenants/not-a-uuid/clinical-media/${rnd()}`, `tenants/${A.tenantId}/clinical-media/ABC`]) {
      expect(await pgCode(unref([k]))).toBe("22023");
    }
    expect(await pgCode(unref(Array.from({ length: 1001 }, () => mediaObjectKey(A.tenantId, rnd()))))).toBe("22023");
    const c = await w.app.connect();
    try {
      await c.query("begin isolation level repeatable read");
      expect(await pgCode(c.query(`select * from public.object_gc_unreferenced($1::text[])`, [[mediaObjectKey(A.tenantId, rnd())]]))).toBe("22023");
    } finally {
      await c.query("rollback");
      c.release();
    }
    expect(await pgCode(w.as(DOC, (db) => db.query(`select * from public.object_gc_unreferenced($1::text[])`, [[mediaObjectKey(A.tenantId, rnd())]])))).toBe("42501");
  });

  it("keeps the key of an upload in flight (media_object_put's shared lock), and returns it once that transaction rolled back", async () => {
    const img = png(200, 150, 33);
    const key = mediaObjectKey(A.tenantId, sha(img));
    let seen: string[] | null = null;
    const rolledBack = new Error("rollback");
    await expect(w.as(DOC, async (db) => {
      await objectMediaStore(mem.os, ring).put(db, { sha256: sha(img), contentType: "image/png", bytes: img });
      seen = await unref([key]);
      throw rolledBack; // as media_add refusing after the upload
    })).rejects.toBe(rolledBack);
    expect(seen).toEqual([]);
    expect(mem.objects.has(key)).toBe(true); // the orphan the GC exists for
    expect(await unref([key])).toEqual([key]);
  });

  it("an upload of the same bytes waits for the worker's transaction (the delete happens before the new object is written)", async () => {
    const img = png(210, 150, 34);
    const key = mediaObjectKey(A.tenantId, sha(img));
    const gc = await w.app.connect();
    try {
      await gc.query("begin");
      expect((await gc.query(`select k from public.object_gc_unreferenced($1::text[]) as k`, [[key]])).rows.map((r) => r.k)).toEqual([key]);
      let done = false;
      const upload = w.as(DOC, (db) => objectMediaStore(mem.os, ring).put(db, { sha256: sha(img), contentType: "image/png", bytes: img })).then(() => { done = true; });
      await new Promise((r) => setTimeout(r, 300));
      expect(done).toBe(false); // blocked on the lock the worker holds
      await gc.query("commit");
      await upload;
    } finally {
      gc.release();
    }
    expect(mem.objects.has(key)).toBe(true);
    expect(await unref([key])).toEqual([]); // the committed row now keeps it
  });
});

describe("runObjectGc", () => {
  beforeEach(() => {
    resetObjectGcForTests();
    mem.objects.clear();
    mem.deletes.length = 0;
    mem.setFailList(false);
    mem.setFailDelete(false);
  });
  const run = (bounds = {}) => runObjectGc(w.app, { objects: { os: mem.os, ring }, bounds });

  it("deletes old unreferenced media objects only: young, referenced, exports/, other shapes and unknown tenants stay", async () => {
    const oldOrphan = mediaObjectKey(A.tenantId, rnd());
    const oldPubOrphan = pub(B.tenantId, rnd());
    const keep = [
      mediaObjectKey(A.tenantId, rnd()), // young (23 h)
      mediaObjectKey(A.tenantId, refA), // referenced
      pub(A.tenantId, pubA), // referenced
      mediaObjectKey(B.tenantId, rnd()).replace("clinical-media", "signed-pdf"), // not a GC prefix
      mediaObjectKey(randomUUID(), rnd()), // unknown tenant
      `exports/tenants/${A.tenantId}/${randomUUID()}/g1/data.json`, // the export job's
    ];
    mem.seed(oldOrphan, 2 * DAY);
    mem.seed(oldPubOrphan, DAY + 60_000);
    mem.seed(keep[0], DAY - 3_600_000);
    for (const k of keep.slice(1)) mem.seed(k, 30 * DAY);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const r = await run();
    expect(r).toMatchObject({ deleted: 2, candidates: 2, code: null, skipped: false });
    expect(mem.deletes.sort()).toEqual([oldOrphan, oldPubOrphan].sort());
    for (const k of keep) expect(mem.objects.has(k)).toBe(true);
    expect(JSON.stringify(log.mock.calls)).not.toContain(A.tenantId); // counts only
    log.mockRestore();
  });

  it("never goes below the 24 h window, whatever it is given", async () => {
    const k = mediaObjectKey(A.tenantId, rnd());
    mem.seed(k, 3_600_000);
    expect(await run({ minAgeMs: 0 })).toMatchObject({ deleted: 0, candidates: 0 });
    expect(mem.objects.has(k)).toBe(true);
  });

  it("caps deletes per run across pages and continues where it stopped on the next run", async () => {
    const orphans = Array.from({ length: 7 }, () => mediaObjectKey(A.tenantId, rnd()));
    for (const k of orphans) mem.seed(k, 2 * DAY);
    mem.seed(mediaObjectKey(A.tenantId, refA), 2 * DAY);
    const b = { maxDeletes: 3, pageSize: 2 };
    expect(await run(b)).toMatchObject({ deleted: 3, code: null });
    expect(await run(b)).toMatchObject({ deleted: 3, code: null });
    expect(await run(b)).toMatchObject({ deleted: 1, code: null });
    expect(mem.deletes.sort()).toEqual([...orphans].sort());
    expect(mem.objects.has(mediaObjectKey(A.tenantId, refA))).toBe(true);
  });

  it("a reference-check failure deletes nothing and never throws", async () => {
    mem.seed(mediaObjectKey(A.tenantId, rnd()), 2 * DAY);
    const broken = {
      async connect() {
        return {
          async query(sql: string) { if (sql.includes("object_gc_unreferenced")) throw Object.assign(new Error("boom"), { code: "57014" }); return { rows: [] }; },
          release() {},
        };
      },
    } as unknown as pg.Pool;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await runObjectGc(broken, { objects: { os: mem.os, ring } })).toMatchObject({ deleted: 0, code: "reference_check_failed" });
    expect(mem.deletes).toEqual([]);
    expect(await run()).toMatchObject({ skipped: true }); // backed off
    err.mockRestore();
  });

  it("a listing or delete failure ends the run, backs off and never throws", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    mem.seed(mediaObjectKey(A.tenantId, rnd()), 2 * DAY);
    mem.setFailList(true);
    expect(await run()).toMatchObject({ deleted: 0, code: "list_503" });
    expect(await run()).toMatchObject({ skipped: true });
    resetObjectGcForTests();
    mem.setFailList(false);
    mem.setFailDelete(true);
    mem.seed(mediaObjectKey(A.tenantId, rnd()), 2 * DAY);
    expect(await run()).toMatchObject({ deleted: 0, code: "delete_403" });
    expect(await run()).toMatchObject({ skipped: true });
    expect(mem.objects.size).toBe(2);
    expect(err.mock.calls.every((c) => !JSON.stringify(c).includes(A.tenantId))).toBe(true);
    err.mockRestore();
  });

  it("holds the upload locks for a while after a delete it abandoned (a late DELETE must not hit a re-upload)", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    resetObjectGcForTests();
    mem.setFailDelete(false);
    mem.setHangDelete(true);
    mem.seed(mediaObjectKey(A.tenantId, rnd()), 2 * DAY);
    const t0 = Date.now();
    expect(await run({ callTimeoutMs: 50, abandonedDeleteHoldMs: 400 })).toMatchObject({ deleted: 0, code: "delete_timeout" });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(400);
    mem.setHangDelete(false);
    resetObjectGcForTests();
    err.mockRestore();
  });

  it("is a no-op without an object store", async () => {
    expect(await runObjectGc(w.app, { objects: null })).toEqual({ listed: 0, candidates: 0, deleted: 0, skipped: false, code: null });
  });
});
