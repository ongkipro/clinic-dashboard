// HYG-AUDIT-53 round 2 (R3): the object store end to end through the real entry points, against a local MinIO and PostgreSQL —
// Ambil Foto (uploadAction) → the photo route (/pasien/foto/<id>: full, thumbnail, download) → the export worker (object-store media
// in the archive) → the export download route (POST /ekspor/<id>/unduh) → the expiry job deleting the bucket objects (idempotent,
// the tenant's own keys only). Runs only with RUN_S3=1 and docker. Only the request context, the auth step-up and next/cache are
// stubbed. Synthetic data only (MIG-2).
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ActingContext } from "../../src/modules/org/identity";

const cur = vi.hoisted(() => ({ ctx: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("redirect"); }) }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => (cur.ctx ? { kind: "ok", active: { context: cur.ctx } } : { kind: "redirect", to: "/masuk" })),
  appPool: vi.fn(async () => cur.pool),
}));
vi.mock("../../src/auth/instance", async () => {
  const { stepUpForTests } = await import("../support/step-up");
  return { getAuth: async () => ({ freshStepUp: async () => stepUpForTests(), stepUp: async () => stepUpForTests() }) };
});

const run = !!process.env.RUN_S3;
const { GET } = await import("../../src/app/(app)/pasien/foto/[mediaId]/route");
const { POST } = await import("../../src/app/(app)/ekspor/[id]/unduh/route");
const { uploadAction } = await import("../../src/app/(app)/pemeriksaan/_media/actions");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { setConfiguredObjectsForTests } = await import("../../src/lib/object-store");
const { setKekRingForTests } = await import("../../src/lib/keys/runtime");
const { mediaObjectKey } = await import("../../src/modules/clinical/media/store");
const { exportObjectKey } = await import("../../src/modules/export/store");
const { unzipStore } = await import("../../src/modules/export/export");
const { requestTenantExport } = await import("../../src/modules/export/tenant.export");
const { runExportExpireBatch, runExportWorkerOnce } = await import("../../src/workers/export");
const { stepUpForTests } = await import("../support/step-up");
const { webpLossy, world } = await import("../clinical/media-world");
const { startMinio } = await import("./minio");

type W = Awaited<ReturnType<typeof world>>;
type P = Awaited<ReturnType<W["person"]>>;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const key = () => crypto.randomUUID();

describe.skipIf(!run)("object store through the photo route, Ambil Foto, the export download and the expiry job (local MinIO)", () => {
  let m: Awaited<ReturnType<typeof startMinio>>;
  let w: W;
  let A: Awaited<ReturnType<W["tenant"]>>;
  let B: Awaited<ReturnType<W["tenant"]>>;
  let DOC: P; let OWN: P; let BDOC: P; let BOWN: P;
  let patient: string; let visit: string;
  const ring = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
  const full = webpLossy(2048, 1536, 77);
  const thumb = webpLossy(480, 360, 9);

  const act = async (p: P) => { cur.ctx = (await w.context(p)) as ActingContext; };
  const photo = (id: string, q = "") => GET(new Request(`http://localhost/pasien/foto/${id}${q}`), { params: Promise.resolve({ mediaId: id }) } as never);
  const download = (id: string) => {
    const f = new FormData();
    const c = renderedContext(cur.ctx as ActingContext);
    f.set("ctx_t", c.t); f.set("ctx_r", c.r); f.set("ctx_b", c.b);
    return POST(new Request(`http://app.test/ekspor/${id}/unduh`, { method: "POST", headers: { origin: "http://app.test", host: "app.test" }, body: f }),
      { params: Promise.resolve({ id }) } as never);
  };

  beforeAll(async () => {
    m = await startMinio();
    setConfiguredObjectsForTests({ os: m.os, ring });
    setKekRingForTests(ring);
    w = await world();
    cur.pool = w.app;
    A = await w.tenant();
    B = await w.tenant();
    DOC = await w.person(A, "doctor", A.b1);
    OWN = await w.person(A, "owner");
    BDOC = await w.person(B, "doctor", B.b1);
    BOWN = await w.person(B, "owner");
    patient = await w.patient(A);
    visit = await w.visit(A, patient);
  }, 300_000);

  afterAll(async () => {
    setConfiguredObjectsForTests(undefined);
    setKekRingForTests(undefined);
    await w?.close();
    m?.stop();
  });

  let mediaId = "";
  it("Ambil Foto stores the photo and its thumbnail encrypted in the bucket, not in PostgreSQL", async () => {
    await act(DOC);
    const f = new FormData();
    const c = renderedContext(cur.ctx as ActingContext);
    f.set("ctx_t", c.t); f.set("ctx_r", c.r); f.set("ctx_b", c.b);
    f.set("key", key()); f.set("path", `/pemeriksaan/${visit}`); f.set("visit", visit); f.set("patient", patient); f.set("angle", "depan"); f.set("area", "face");
    f.set("full", new Blob([new Uint8Array(full)], { type: "image/webp" }), "foto.webp");
    f.set("thumb", new Blob([new Uint8Array(thumb)], { type: "image/webp" }), "kecil.webp");
    expect(await uploadAction({ n: 0 }, f)).toMatchObject({ ok: "Foto tersimpan." });
    mediaId = (await w.h.admin.query(`select id from clinical_media where visit_id = $1`, [visit])).rows[0].id as string;
    const blobs = (await w.h.admin.query(`select sha256, content is null as gone from clinical_media_blobs where tenant_id = $1 order by sha256`, [A.tenantId])).rows;
    expect(blobs).toEqual([sha(full), sha(thumb)].sort().map((s) => ({ sha256: s, gone: true })));
    for (const b of [full, thumb]) {
      const stored = (await m.os.get(mediaObjectKey(A.tenantId, sha(b))))!;
      expect(stored.includes(b)).toBe(false);
    }
  });

  it("the photo route serves the full image, the thumbnail and the download from the bucket; another tenant gets a bare 404", async () => {
    await act(DOC);
    const r = await photo(mediaId);
    expect(r.status).toBe(200);
    expect(Buffer.from(await r.arrayBuffer()).equals(full)).toBe(true);
    expect(r.headers.get("content-type")).toBe("image/webp");
    const small = await photo(mediaId, "?ukuran=kecil");
    expect(small.status).toBe(200);
    expect(Buffer.from(await small.arrayBuffer()).equals(thumb)).toBe(true);
    const dl = await photo(mediaId, "?unduh=1");
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(Buffer.from(await dl.arrayBuffer()).equals(full)).toBe(true);
    await act(BDOC);
    expect((await photo(mediaId)).status).toBe(404);
  });

  it("a tampered bucket object is a bare 404, never the tampered bytes", async () => {
    const k = mediaObjectKey(A.tenantId, sha(full));
    const original = (await m.os.get(k))!;
    try {
      const t = Buffer.from(original);
      t[t.length - 2] ^= 1;
      await m.os.put(k, t);
      await act(DOC);
      expect((await photo(mediaId)).status).toBe(404);
    } finally {
      await m.os.put(k, original);
    }
    expect((await photo(mediaId)).status).toBe(200);
  });

  let exportId = "";
  it("the export worker puts the bucket photo in the archive and the download route returns it; another tenant's owner cannot", async () => {
    exportId = (await w.as(OWN, (db) => requestTenantExport(db, `s3-route-${key()}`, stepUpForTests()))).id;
    expect(await runExportWorkerOnce(w.app)).toMatchObject({ kind: "ready", exportId });
    expect((await w.h.admin.query(`select count(*)::int as n from tenant_export_files where export_id = $1 and bytes is not null`, [exportId])).rows[0].n).toBe(0);
    await act(OWN);
    const r = await download(exportId);
    expect(r.status).toBe(200);
    const zip = unzipStore(new Uint8Array(await r.arrayBuffer()));
    const media = [...zip.entries()].filter(([p]) => p.startsWith("media/"));
    expect(media).toHaveLength(1);
    expect(Buffer.from(media[0][1]).equals(full)).toBe(true);
    await act(BOWN);
    expect((await download(exportId)).status).toBe(404);
  });

  it("the expiry job deletes the expired export's objects (its tenant's keys only), idempotently, and logs no key", async () => {
    // Tenant B's export objects must survive A's purge.
    const bExport = (await w.as(BOWN, (db) => requestTenantExport(db, `s3-route-b-${key()}`, stepUpForTests()))).id;
    expect(await runExportWorkerOnce(w.app)).toMatchObject({ kind: "ready", exportId: bExport });
    const files = async (id: string) => (await w.h.admin.query(`select tenant_id, export_id, generation, path, object_deleted_at from tenant_export_files where export_id = $1`, [id])).rows as
      { tenant_id: string; export_id: string; generation: number; path: string; object_deleted_at: Date | null }[];
    const keys = async (id: string) => (await files(id)).map((f) => exportObjectKey({ tenantId: f.tenant_id, exportId: f.export_id, generation: f.generation, path: f.path }));
    const aKeys = await keys(exportId);
    const bKeys = await keys(bExport);
    for (const k of aKeys) expect(await m.os.head(k)).not.toBeNull();

    await w.h.admin.query(`alter table tenant_exports disable trigger tenant_exports_guard`);
    // One timestamp: tenant_exports_check requires expires_at = completed_at + 24 h exactly (two clock_timestamp() calls differ).
    await w.h.admin.query(`update tenant_exports e set completed_at = t.c - interval '25 hours', expires_at = t.c - interval '1 hour'
                             from (select clock_timestamp() as c) t where e.id = $1`, [exportId]);
    await w.h.admin.query(`alter table tenant_exports enable always trigger tenant_exports_guard`);

    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a) => { logs.push(a.map(String).join(" ")); });
    const spyE = vi.spyOn(console, "error").mockImplementation((...a) => { logs.push(a.map(String).join(" ")); });
    try {
      const r1 = await runExportExpireBatch(w.app);
      expect(r1).toMatchObject({ expiredReady: 1, deletedObjects: aKeys.length });
      for (const k of aKeys) expect(await m.os.head(k)).toBeNull();
      for (const k of bKeys) expect(await m.os.head(k)).not.toBeNull();
      expect((await files(exportId)).every((f) => f.object_deleted_at !== null)).toBe(true);
      // Idempotent: nothing left to delete; a mark lost after a delete only repeats a delete that succeeds on a missing key.
      expect(await runExportExpireBatch(w.app)).toMatchObject({ deletedObjects: 0 });
      await w.h.admin.query(`update tenant_export_files set object_deleted_at = null where export_id = $1`, [exportId]);
      expect(await runExportExpireBatch(w.app)).toMatchObject({ deletedObjects: aKeys.length });
      for (const k of bKeys) expect(await m.os.head(k)).not.toBeNull();
    } finally {
      spy.mockRestore();
      spyE.mockRestore();
    }
    for (const l of logs) {
      expect(l).not.toContain(exportId);
      expect(l).not.toContain(A.tenantId);
      expect(l).not.toContain("tenants/");
    }
    // The download of the expired export refuses.
    await act(OWN);
    expect((await download(exportId)).status).toBe(410);
  });

  it("the purge definers run only on the unbound worker connection", async () => {
    await expect(w.as(OWN, (db) => db.query(`select * from export_object_purge_due(10)`))).rejects.toThrow(/unbound/);
    await expect(w.as(OWN, (db) => db.query(`select export_object_purged($1, $2, 1, 'csv/x.csv', true)`, [A.tenantId, exportId]))).rejects.toThrow(/unbound/);
  });
});
