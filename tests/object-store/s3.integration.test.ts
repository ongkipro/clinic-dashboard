// HYG-AUDIT-53 (R3): the S3-compatible object store against a local MinIO (never a cloud endpoint) and the real PostgreSQL
// migrations (0168). Runs only with RUN_S3=1 and docker: CI without docker skips it. The container gets throwaway credentials
// generated here and is removed afterwards. Synthetic data only (MIG-2).
//   RUN_S3=1 TEST_DATABASE_URL=... pnpm exec vitest run tests/object-store/s3.integration.test.ts
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenantContext } from "../../src/db/rls/context";
import { CommandError } from "../../src/lib/command";
import type { KekRing } from "../../src/lib/keys/envelope";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { setConfiguredObjectsForTests } from "../../src/lib/object-store";
import { createObjectStore, type ObjectStore, ObjectStoreError } from "../../src/lib/object-store/client";
import type { ObjectStoreConfig } from "../../src/lib/object-store/config";
import { sealObject } from "../../src/lib/object-store/crypt";
import { addMedia, issueToken, redeemToken } from "../../src/modules/clinical/media/media";
import { configuredMediaStore, dbMediaStore, mediaObjectKey, objectMediaStore } from "../../src/modules/clinical/media/store";
import { ExportRuleError, unzipStore } from "../../src/modules/export/export";
import { dbExportStore, exportObjectKey, objectExportStore } from "../../src/modules/export/store";
import { hydrateSnapshotMedia, releaseTenantExport, requestTenantExport, type TenantSnapshot } from "../../src/modules/export/tenant.export";
import { runExportWorkerOnce } from "../../src/workers/export";
import { OBJECT_GC_MIN_AGE_MS, resetObjectGcForTests, runObjectGc } from "../../src/workers/object-gc";
import { type P, png, type T, world, type World } from "../clinical/media-world";
import { stepUpForTests } from "../support/step-up";
import { startMinio } from "./minio";

const ring: KekRing = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
const sha = (b: Buffer | Uint8Array) => createHash("sha256").update(b).digest("hex");
const key = () => crypto.randomUUID();
const codeOf = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof ExportRuleError ? `${e.code}:${e.reason}` : e instanceof CommandError ? e.code : `raw:${(e as Error).message}`));

describe.skipIf(!process.env.RUN_S3)("S3-compatible object store (local MinIO)", () => {
  let stopMinio: (() => void) | undefined;
  let cfg: ObjectStoreConfig;
  let os: ObjectStore;
  let w: World;
  let A: T; let B: T; let C: T;
  let DOC: P; let BDOC: P; let OWN: P; let BOWN: P; let COWN: P;

  beforeAll(async () => {
    const m = await startMinio();
    cfg = m.cfg;
    os = m.os;
    stopMinio = m.stop;
    w = await world();
    A = await w.tenant();
    B = await w.tenant();
    DOC = await w.person(A, "doctor", A.b1);
    BDOC = await w.person(B, "doctor", B.b1);
    OWN = await w.person(A, "owner");
    BOWN = await w.person(B, "owner");
    C = await w.tenant(); // export tenant without media
    COWN = await w.person(C, "owner");
  }, 300_000);

  afterAll(async () => {
    setConfiguredObjectsForTests(undefined);
    setKekRingForTests(undefined);
    await w?.close();
    stopMinio?.();
  });

  it("client: put, head, get and delete one object; a missing object is null", async () => {
    const body = randomBytes(1000);
    await os.put("tenants/x/uji/satu", body);
    expect(await os.head("tenants/x/uji/satu")).toEqual({ size: 1000 });
    expect((await os.get("tenants/x/uji/satu"))!.equals(body)).toBe(true);
    await os.delete("tenants/x/uji/satu");
    expect(await os.get("tenants/x/uji/satu")).toBeNull();
    expect(await os.head("tenants/x/uji/satu")).toBeNull();
    await expect(os.get("../luar")).rejects.toThrow(ObjectStoreError);
  });

  it("client: a wrong secret is refused (403) and the error carries no credential or key", async () => {
    const bad = createObjectStore({ ...cfg, secretAccessKey: `${cfg.secretAccessKey}x` });
    const e = await bad.get("tenants/x/rahasia").then(() => null, (x) => x as ObjectStoreError);
    expect(e).toBeInstanceOf(ObjectStoreError);
    expect(e!.status).toBe(403);
    expect(e!.message).not.toContain(cfg.secretAccessKey);
    expect(e!.message).not.toContain(cfg.accessKeyId);
    expect(e!.message).not.toContain("rahasia");
  });

  it("media: upload encrypted before registering, served through the token, with the database row holding no bytes", async () => {
    const store = objectMediaStore(os, ring);
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const full = png(1200, 1600, 300);
    const { mediaId, objectKey } = await w.as(DOC, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "depan", fileName: "depan.png", bytes: full }, store));
    expect(objectKey).toBe(mediaObjectKey(A.tenantId, sha(full)));
    const row = (await w.h.admin.query(`select content is null as gone, size_bytes from clinical_media_blobs where tenant_id = $1 and sha256 = $2`, [A.tenantId, sha(full)])).rows[0];
    expect(row).toEqual({ gone: true, size_bytes: full.length });
    const stored = (await os.get(objectKey))!;
    expect(stored.includes(full)).toBe(false); // the provider sees ciphertext only
    const t = await w.as(DOC, (db) => issueToken(db, key(), mediaId, "view", 60));
    const served = await w.as(DOC, (db) => redeemToken(db, t.token, store));
    expect(served.bytes.equals(full)).toBe(true);
    // The database store never serves an object-store row.
    const t2 = await w.as(DOC, (db) => issueToken(db, key(), mediaId, "view", 60));
    expect(await codeOf(w.as(DOC, (db) => redeemToken(db, t2.token, dbMediaStore)))).toBe("ERR_NOT_FOUND");
  });

  it("media: a row stored in the database before the switch is still served by the object store adapter", async () => {
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const doc = Buffer.from("%PDF-1.4\n% rujukan sintetis lama\n%%EOF\n", "latin1");
    const { mediaId } = await w.as(DOC, (db) => addMedia(db, key(), { visitId: v, kind: "document", fileName: "lama.pdf", bytes: doc }, dbMediaStore));
    const t = await w.as(DOC, (db) => issueToken(db, key(), mediaId, "view", 60));
    expect((await w.as(DOC, (db) => redeemToken(db, t.token, objectMediaStore(os, ring)))).bytes.equals(doc)).toBe(true);
  });

  it("media: another tenant's object under this tenant's key, a tampered object and a re-sealed different object are refused", async () => {
    const store = objectMediaStore(os, ring);
    const pa = await w.patient(A);
    const va = await w.visit(A, pa);
    const a = png(800, 600, 50);
    const { mediaId: ma, objectKey: ka } = await w.as(DOC, (db) => addMedia(db, key(), { visitId: va, kind: "photo", angle: "depan", fileName: "a.png", bytes: a }, store));
    const pb = await w.patient(B);
    const vb = await w.visit(B, pb);
    const b = png(800, 600, 51);
    const { objectKey: kb } = await w.as(BDOC, (db) => addMedia(db, key(), { visitId: vb, kind: "photo", angle: "depan", fileName: "b.png", bytes: b }, store));
    const original = (await os.get(ka))!;
    const open = async () => {
      const t = await w.as(DOC, (db) => issueToken(db, key(), ma, "view", 60));
      return codeOf(w.as(DOC, (db) => redeemToken(db, t.token, store)));
    };
    try {
      await os.put(ka, (await os.get(kb))!); // B's ciphertext copied over A's key: bound to B's key, does not decrypt
      expect(await open()).toBe("ERR_NOT_FOUND");
      const flipped = Buffer.from(original);
      flipped[flipped.length - 3] ^= 1;
      await os.put(ka, flipped);
      expect(await open()).toBe("ERR_NOT_FOUND");
      await os.put(ka, sealObject(ring, ka, png(800, 600, 52))); // decrypts, but the sha256 the database recorded does not match
      const t = await w.as(DOC, (db) => issueToken(db, key(), ma, "view", 60));
      const why = await w.as(DOC, (db) => redeemToken(db, t.token, store)).then(() => "ok", (e) => (e as { reason?: string }).reason);
      expect(why).toBe("integrity");
      await os.delete(ka);
      expect(await open()).toBe("ERR_NOT_FOUND");
    } finally {
      await os.put(ka, original);
    }
    expect(await open()).toBe("ok");
    // B's doctor cannot reach A's media at all: the database refuses before any fetch.
    await expect(w.as(BDOC, (db) => issueToken(db, key(), ma, "view", 60))).rejects.toThrow();
  });

  it("media: the configured store is selected by configuration and a partial configuration is never a silent database fallback", async () => {
    setConfiguredObjectsForTests(null);
    expect(configuredMediaStore()).toBe(dbMediaStore);
    setConfiguredObjectsForTests({ os, ring });
    expect(configuredMediaStore()).not.toBe(dbMediaStore);
    const p = await w.patient(A);
    const v = await w.visit(A, p);
    const img = png(640, 480, 77);
    await w.as(DOC, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "samping", fileName: "s.png", bytes: img }));
    expect(await os.head(mediaObjectKey(A.tenantId, sha(img)))).not.toBeNull();
    setConfiguredObjectsForTests(undefined);
  });

  it("export: the worker writes encrypted objects, release reads them back, another tenant cannot, and a tampered object refuses", async () => {
    const store = objectExportStore(os, ring);
    const proof = stepUpForTests();
    const req = await w.as(COWN, (db) => requestTenantExport(db, `s3-exp-${key()}`, proof));
    const built = await runExportWorkerOnce(w.app, { store, kekRing: ring });
    expect(built).toMatchObject({ kind: "ready", exportId: req.id });
    const files = (await w.h.admin.query(`select path, size, bytes is null as gone from tenant_export_files where export_id = $1 order by path`, [req.id])).rows as { path: string; size: string; gone: boolean }[];
    expect(files.length).toBeGreaterThan(0);
    expect(files.every((f) => f.gone)).toBe(true);
    const k0 = exportObjectKey({ tenantId: C.tenantId, exportId: req.id, generation: 1, path: files[0].path });
    expect(await os.head(k0)).not.toBeNull();

    const ctxA = await w.context(COWN);
    const out = await releaseTenantExport(w.app, ctxA, req.id, proof, store);
    const names = [...unzipStore(out.zip).keys()];
    for (const f of files) expect(names).toContain(f.path);
    // The database store cannot release an object-store export.
    expect(await codeOf(releaseTenantExport(w.app, ctxA, req.id, proof, dbExportStore))).toBe("ERR_VERSION_CONFLICT:export_bytes_missing");
    // Tenant B's owner: the database refuses before any fetch.
    expect(await codeOf(releaseTenantExport(w.app, await w.context(BOWN), req.id, proof, store))).toBe("ERR_NOT_FOUND:export");

    const original = (await os.get(k0))!;
    try {
      const t = Buffer.from(original);
      t[t.length - 1] ^= 1;
      await os.put(k0, t);
      expect(await codeOf(releaseTenantExport(w.app, ctxA, req.id, proof, store))).toBe("ERR_VERSION_CONFLICT:export_bytes_tampered");
      await os.put(k0, sealObject(ring, k0, Buffer.from("isi lain")));
      expect(await codeOf(releaseTenantExport(w.app, ctxA, req.id, proof, store))).toBe("ERR_VERSION_CONFLICT:export_size_mismatch");
      await os.put(k0, sealObject(ring, k0, Buffer.alloc(Number(files[0].size), 0x41))); // same size, other bytes: the sha256 check
      expect(await codeOf(releaseTenantExport(w.app, ctxA, req.id, proof, store))).toMatch(/^ERR_VERSION_CONFLICT:manifest_integrity/);
    } finally {
      await os.put(k0, original);
    }
  });

  it("export: object-store media in a snapshot are fetched, decrypted and checked against the recorded sha256", async () => {
    const img = png(320, 240, 9);
    const k = mediaObjectKey(A.tenantId, sha(img));
    await os.put(k, sealObject(ring, k, img));
    const snap = { tenant: { id: A.tenantId, legal_name: "PT Sintetis" }, media: [{ id: key(), patient_id: key(), content_type: "image/png", sha256: sha(img), content_b64: null }] } as unknown as TenantSnapshot;
    const filled = await hydrateSnapshotMedia(snap, { os, ring });
    expect(Buffer.from(filled.media[0].content_b64!, "base64").equals(img)).toBe(true);
    expect(await codeOf(hydrateSnapshotMedia(snap, null))).toBe("ERR_VERSION_CONFLICT:media_bytes_missing");
    // The same object read as tenant B's media: bound to A's key, refused.
    const asB = { ...snap, tenant: { id: B.tenantId, legal_name: "PT B" } } as TenantSnapshot;
    expect(await codeOf(hydrateSnapshotMedia(asB, { os, ring }))).toBe("ERR_VERSION_CONFLICT:media_bytes_missing");
    // A decryptable object with other bytes fails the sha256 check.
    await os.put(k, sealObject(ring, k, png(320, 240, 10)));
    expect(await codeOf(hydrateSnapshotMedia(snap, { os, ring }))).toBe("ERR_VERSION_CONFLICT:media_integrity");
  });

  it("wired: with the store configured, the worker exports object-store media and the photo route's default store serves them", async () => {
    setConfiguredObjectsForTests({ os, ring });
    setKekRingForTests(ring);
    try {
      const D = await w.tenant();
      const ddoc = await w.person(D, "doctor", D.b1);
      const down = await w.person(D, "owner");
      const p = await w.patient(D);
      const v = await w.visit(D, p);
      const img = png(1024, 768, 123);
      const { mediaId } = await w.as(ddoc, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "depan", fileName: "d.png", bytes: img }));
      const t = await w.as(ddoc, (db) => issueToken(db, key(), mediaId, "view", 60));
      expect((await w.as(ddoc, (db) => redeemToken(db, t.token))).bytes.equals(img)).toBe(true);
      const proof = stepUpForTests();
      const req = await w.as(down, (db) => requestTenantExport(db, `s3-wired-${key()}`, proof));
      const built = await runExportWorkerOnce(w.app);
      expect(built).toMatchObject({ kind: "ready", exportId: req.id });
      const zip = unzipStore((await releaseTenantExport(w.app, await w.context(down), req.id, proof)).zip);
      const media = [...zip.entries()].filter(([path]) => path.startsWith("media/"));
      expect(media).toHaveLength(1);
      expect(Buffer.from(media[0][1]).equals(img)).toBe(true);
    } finally {
      setConfiguredObjectsForTests(undefined);
      setKekRingForTests(undefined);
    }
  });

  it("the app role cannot register an object without an uploader context, nor put an export object from a bound connection", async () => {
    await expect(withTenantContext(w.app, await w.context(OWN), (db) => db.query(`select media_object_put($1, 'image/png', 10)`, ["a".repeat(64)]))).rejects.toThrow(/ERR_FORBIDDEN/);
    await expect(withTenantContext(w.app, await w.context(OWN), (db) => db.query(`select export_put_object(gen_random_uuid(), 1, 'csv/x.csv', 'csv', $1, 1)`, ["a".repeat(64)]))).rejects.toThrow(/unbound/);
  });

  // HYG-AUDIT-78 (0183). Last in this suite: it collects the orphans the cases above left. MinIO stamps LastModified now, so the GC's
  // clock is moved 2 days ahead instead of the objects back (the 24 h floor is in the job). Page size 2 exercises real continuation tokens.
  it("orphan GC: real ListObjectsV2 paging; deletes an unreferenced media object, keeps referenced media and every exports/ object", async () => {
    const all = async (prefix: string) => {
      const keys: string[] = [];
      let token: string | null = null;
      do {
        const p = await os.list(prefix, { token, maxKeys: 2 });
        keys.push(...p.objects.map((o) => o.key));
        token = p.next;
      } while (token);
      return keys;
    };
    const orphan = mediaObjectKey(A.tenantId, sha(randomBytes(64)));
    await os.put(orphan, sealObject(ring, orphan, Buffer.from("yatim")));
    const referenced = (await w.h.admin.query<{ k: string }>(
      `select 'tenants/' || tenant_id || '/clinical-media/' || sha256 as k from clinical_media_blobs where content is null and tenant_id = any($1::uuid[])`,
      [[A.tenantId, B.tenantId, C.tenantId]])).rows.map((r) => r.k);
    expect(referenced.length).toBeGreaterThan(0);
    const exportsBefore = await all("exports/");
    expect((await all("tenants/")).includes(orphan)).toBe(true);
    resetObjectGcForTests();
    const r = await runObjectGc(w.app, { objects: { os, ring }, bounds: { pageSize: 2, maxPages: 500, now: () => Date.now() + 2 * OBJECT_GC_MIN_AGE_MS } });
    expect(r.code).toBeNull();
    expect(r.deleted).toBeGreaterThanOrEqual(1);
    const after = await all("tenants/");
    expect(after.includes(orphan)).toBe(false);
    for (const k of referenced) expect(after.includes(k), "a referenced object is kept").toBe(true);
    expect(await all("exports/")).toEqual(exportsBefore);
    // Without the clock shift nothing is old enough: a second run deletes nothing.
    resetObjectGcForTests();
    expect(await runObjectGc(w.app, { objects: { os, ring }, bounds: { pageSize: 2 } })).toMatchObject({ deleted: 0, code: null });
  });
});
