// SEC-5 (0459, src/workers/audit.ts): each clinic's audit chain is checked once a day; a broken one stands in Kesehatan Sistem, at the clinic and in the
// alert; the copy goes once a day to a create-only store, and only when a bucket is configured. Synthetic data only.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import type { KekRing } from "../../src/lib/keys/envelope";
import { type ObjectStore, ObjectStoreError } from "../../src/lib/object-store/client";
import { auditCopyBucket } from "../../src/lib/object-store/config";
import { openObject } from "../../src/lib/object-store/crypt";
import { evaluateAudit, projectOps } from "../../src/lib/observability/ops";
import { record } from "../../src/modules/audit/audit";
import { assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { auditCopyStore, runAuditCheck } from "../../src/workers/audit";
import { createHarness, type Harness, testPool } from "../rls/harness";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let executor: pg.Pool;
let A: string;
let B: string;
const write = new Map<string, () => Promise<unknown>>();

async function clinic(name: string) {
  const id = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [id, name]);
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('O', $1) returning id`, [`${id}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: id, accountId: acc, displayName: "O" });
  await assignRole(h.admin, { tenantId: id, staffId, role: "owner" });
  const ctx = await resolveContext(app, acc, { tenantId: id, actingRole: "owner" });
  write.set(id, () => withTenantContext(app, ctx, (db) => record(db, { action: "export", objectKind: "tenant" })));
  return id;
}
// An S3 that keeps what is written; a second write under the same key is refused when asked (412).
function bucket() {
  const objects = new Map<string, Buffer>();
  const os = {
    async put(key: string, body: Buffer, _type?: string, opts?: { createOnly?: boolean }) {
      if (opts?.createOnly && objects.has(key)) throw new ObjectStoreError("put", 412);
      objects.set(key, body);
    },
    async list(prefix: string) { return { objects: [...objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, lastModified: new Date() })), next: null }; },
  } as unknown as ObjectStore;
  return { os, objects };
}
const ring: KekRing = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
const yesterday = () => h.admin.query(`update ops_audit_checks set checked_at = checked_at - interval '1 day', copied_at = copied_at - interval '1 day'`);
const row = async (t: string) => (await h.admin.query(`select broken_seq, checked_at, copied_at, copied_seq from ops_audit_checks where tenant_id = $1`, [t])).rows[0];
const ops = async () => projectOps((await app.query(`select ops_health_snapshot() s`)).rows[0].s)!;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_app"])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  executor = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_executor"])), max: 2 });
  A = await clinic("PT Audit A");
  B = await clinic("PT Audit B");
  for (const t of [A, A, B]) await write.get(t)!();
}, 300_000);
afterAll(async () => {
  await executor?.end();
  await owner?.end();
  await app?.end();
  await h?.close();
});

describe("daily check of the audit log", () => {
  it("without a bucket: every clinic is checked once a day, nothing is copied", async () => {
    expect(evaluateAudit(await ops())).toEqual({ status: "off", reasons: [] }); // never a green light before the first check
    expect(await runAuditCheck(executor)).toEqual([]); // the environment of the tests has no AUDIT_COPY_BUCKET
    const first = await row(A);
    expect(first).toMatchObject({ broken_seq: null, copied_at: null });
    expect(evaluateAudit(await ops())).toEqual({ status: "ok", reasons: [] });
    await runAuditCheck(executor);
    expect((await row(A)).checked_at).toEqual(first.checked_at); // not again the same day
  });

  it("with a bucket: one sealed, create-only copy a day of what is new", async () => {
    const { os, objects } = bucket();
    const store = auditCopyStore({ os, ring });
    const first = await runAuditCheck(executor, store); // the check of today is done, its copy is not
    expect(first.map((c) => [c.tenantId, c.fromSeq, c.toSeq]).sort()).toEqual([[A, 1, 2], [B, 1, 1]].sort());
    expect(await runAuditCheck(executor, store)).toEqual([]);
    await write.get(A)!();
    expect(await runAuditCheck(executor, store)).toEqual([]); // tomorrow
    await yesterday();
    expect((await runAuditCheck(executor, store)).map((c) => [c.tenantId, c.fromSeq, c.toSeq])).toEqual([[A, 3, 3]]);
    expect(await row(B)).toMatchObject({ copied_seq: "1" });
    expect(objects.size).toBe(3);
    const [key, sealed] = [...objects][0];
    expect(sealed.includes("audit")).toBe(false);
    expect(openObject(ring, key, sealed).toString()).toContain('"manifest"');
    await expect(store.put(key, Buffer.from("x"), "")).rejects.toMatchObject({ status: 412 });
  });

  it("a broken chain raises the alert, names the clinic and leaves the others alone", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await h.admin.query(`alter table audit_events disable trigger audit_events_no_update`);
    await h.admin.query(`update audit_events set reason_code = 'changed' where tenant_id = $1 and seq = 2`, [A]);
    await h.admin.query(`alter table audit_events enable trigger audit_events_no_update`);
    await yesterday();
    await runAuditCheck(executor, null);
    expect(said.mock.calls).toEqual([["audit: chain broken", { tenant: A, seq: 2 }]]);
    said.mockRestore();
    expect((await row(A)).broken_seq).toBe("2");
    expect((await row(B)).broken_seq).toBeNull();
    const s = await ops();
    expect(s.audit).toMatchObject({ clinics: 2, broken: 1 });
    expect(evaluateAudit(s)).toEqual({ status: "degraded", reasons: ["audit_chain_broken"] });
    const reasons = async (t: string) => (await h.admin.query(`select vendor_tenant_health_reasons($1, now()) r`, [t])).rows[0].r as { code: string; tone: string }[];
    expect(await reasons(A)).toContainEqual(expect.objectContaining({ code: "audit_broken", tone: "alert" }));
    expect((await reasons(B)).map((r) => r.code)).not.toContain("audit_broken");
  });

  it("a copy that fails is a failed job of that clinic, and is due again", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const { os } = bucket();
    const store = auditCopyStore({ os: { ...os, put: async () => { throw new ObjectStoreError("put", 503); } }, ring });
    await yesterday();
    await write.get(B)!();
    await expect(runAuditCheck(executor, store)).rejects.toMatchObject({ code: "tenant_failed" });
    expect(JSON.stringify(said.mock.calls)).toContain(B);
    said.mockRestore();
    expect((await executor.query(`select tenant_id from audit_check_due(true)`)).rows.map((r) => r.tenant_id)).toContain(B);
    expect((await executor.query(`select tenant_id from audit_check_due(false)`)).rows).toEqual([]);
  });

  it("stale checks and copies are said after two days", () => {
    const at = "2026-12-25T03:00:00Z";
    const s = (audit: object) => evaluateAudit(projectOps({ at, audit: { clinics: 1, broken: 0, checked_at: at, check_age_seconds: 60, ...audit } })!).reasons;
    expect(s({})).toEqual([]);
    expect(s({ check_age_seconds: 48 * 3600 + 1 })).toEqual(["audit_check_stale"]);
    expect(s({ copied_at: at, copy_age_seconds: 48 * 3600 + 1 })).toEqual(["audit_copy_stale"]);
  });

  it("only the executor login, and only outside a clinic", async () => {
    for (const q of [`select audit_check_due(true)`, `select audit_check('${A}', '[]')`, `select audit_copy_rows('${A}', 0, 10)`, `select audit_copy_done('${A}', 1)`]) {
      await expect(app.query(q), q).rejects.toMatchObject({ code: "42501" });
      const c = await executor.connect();
      try {
        await c.query("begin");
        await c.query(`select set_config('app.tenant_id', $1, true)`, [A]);
        await expect(c.query(q), q).rejects.toMatchObject({ code: "42501" });
      } finally {
        await c.query("rollback");
        c.release();
      }
    }
    for (const pool of [app, executor]) await expect(pool.query(`select * from ops_audit_checks`)).rejects.toMatchObject({ code: "42501" });
  });

  it("AUDIT_COPY_BUCKET: a bucket of its own at the configured provider, or none", () => {
    const store = {
      OBJECT_STORE_ENDPOINT: "https://s3.example.test", OBJECT_STORE_REGION: "id-1", OBJECT_STORE_BUCKET: "clinic-media", OBJECT_STORE_ACCESS_KEY_ID: "k",
      OBJECT_STORE_SECRET_ACCESS_KEY: "s", OBJECT_STORE_PATH_STYLE: "true", KEK_FILE: "/run/kek",
    };
    expect(auditCopyBucket({})).toBeNull();
    expect(auditCopyBucket(store)).toBeNull();
    expect(auditCopyBucket({ ...store, AUDIT_COPY_BUCKET: "clinic-audit" })).toBe("clinic-audit");
    expect(() => auditCopyBucket({ AUDIT_COPY_BUCKET: "clinic-audit" })).toThrow("OBJECT_STORE_*");
    expect(() => auditCopyBucket({ ...store, AUDIT_COPY_BUCKET: "clinic-media" })).toThrow("other than");
  });
});
