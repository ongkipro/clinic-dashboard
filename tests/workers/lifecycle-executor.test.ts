// HYG-AUDIT-4 (PR-56, G-04): the lifecycle executor job. An approved suspension / reactivation / exit request is applied once by the
// worker on a clinic_executor pool (vendor_lifecycle_due, 0152 → applyLifecycleRequest); a replay applies nothing; two concurrent
// workers apply it once; rejected, cancelled, pending and billing requests are never applied; other tenants and the tenant's other
// requests are untouched; the owner notice carries ids and states only; the reader is executor-only; the console list says applied /
// blocked; the worker cycle runs the job only with an executor pool.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { cancelLifecycle, decideLifecycle, listLifecycle, requestLifecycle, runLifecycleExecutor } from "../../src/modules/vendor/lifecycle/lifecycle";
import { assignRole, createMembership } from "../../src/modules/org/identity";
import {
  bootstrapVendor, createVendorStaff, decideVendorRequest, requestVendorAction, updateVendorStaff, type VendorCaller,
} from "../../src/modules/vendor/staff/staff";
import { parseWorkerConfig, runWorkerCycle } from "../../src/workers/runner";
import { createHarness, type Harness, testClient, testPool } from "../rls/harness";

let h: Harness;
let owner: pg.Pool;
let exec: pg.Pool;
let exec2: pg.Pool;
let execUrl: string;
let app: pg.Pool;
let consoleDb: pg.Pool;
let opPool: pg.Pool;
let op: pg.PoolClient;
let n = 0;
const IP = "203.0.113.10";
const caller = (accountId: string): VendorCaller => ({ accountId, ip: IP, mfaAt: new Date() });

let PO: string;
let PO2: string;
let PO3: string;
let PO3Id: string;
let FIN: string;
let finTok: string;
let poTok: string;

async function account(): Promise<string> {
  return (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, true) returning id`, [`lx${++n}@vendor-sintetis.test`])).rows[0].id as string;
}
async function session(acc: string): Promise<string> {
  const tok = `lx${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now())`, [acc, tok]);
  return tok;
}
async function clinic(state: string): Promise<string> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Klinik Sintetis ${++n}`]);
  await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'Cabang 1', 'Asia/Jakarta')`, [tenantId]);
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('C', $1) returning id`, [`klinik${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Pemilik ${n}` });
  await assignRole(h.admin, { tenantId, staffId, role: "owner" });
  return tenantId;
}
const approved = async (kind: "suspension" | "exit" | "reactivation", tenantId: string, maker = FIN, checker = PO) => {
  const id = await requestVendorAction(op, caller(maker), tenantId, { kind }, `Permintaan ${kind} untuk uji pelaksana`);
  expect(await decideVendorRequest(op, caller(checker), id, true)).toBe("approved");
  return id;
};
const state = async (t: string) => (await h.admin.query(`select lifecycle_state from tenants_registry where id = $1`, [t])).rows[0].lifecycle_state as string;
const consumedAt = async (id: string) => (await h.admin.query(`select consumed_at from vendor_requests where id = $1`, [id])).rows[0].consumed_at as Date | null;
const consumeLog = async (id: string) =>
  (await h.admin.query(`select outcome, reason_code from vendor_actions where object_id = $1 and action = 'request_consume' order by seq`, [id])).rows;
const events = async (t: string) => (await h.admin.query(`select from_state, to_state, vendor_request_id from tenant_lifecycle_events where tenant_id = $1 order by at`, [t])).rows;

beforeAll(async () => {
  h = await createHarness();
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  execUrl = h.urlAs(await h.createLoginRole("", ["clinic_executor"]));
  exec = testPool({ connectionString: execUrl, max: 3 });
  exec2 = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_executor"])), max: 3 });
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  consoleDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 2 }, VENDOR_GROUP_ROLE);
  opPool = testPool({ connectionString: h.ownerUrl(), max: 1 });
  op = await opPool.connect();
  PO = await account();
  await bootstrapVendor(op, PO, "Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
  PO2 = await account();
  PO3 = await account();
  FIN = await account();
  await createVendorStaff(op, caller(PO), PO2, "Pemilik Platform Kedua", ["platform_owner"]);
  PO3Id = await createVendorStaff(op, caller(PO), PO3, "Pemilik Platform Ketiga", ["platform_owner"]);
  await createVendorStaff(op, caller(PO), FIN, "Keuangan Vendor", ["vendor_finance"]);
  finTok = await session(FIN);
  poTok = await session(PO);
}, 300_000);

afterAll(async () => {
  op?.release();
  await opPool?.end();
  await consoleDb?.end();
  await app?.end();
  await exec2?.end();
  await exec?.end();
  await owner?.end();
  await h?.close();
});

describe("HYG-AUDIT-4: lifecycle executor", () => {
  it("applies an approved suspension once, with the owner notice (ids and states only); a replay applies nothing", async () => {
    const t = await clinic("live");
    const req = await approved("suspension", t);
    expect(await runLifecycleExecutor(exec)).toEqual({ applied: 1, refused: 0, failed: 0, skipped: 0 });
    expect(await state(t)).toBe("suspended");
    expect(await consumedAt(req)).not.toBeNull();
    expect(await events(t)).toEqual([{ from_state: "live", to_state: "suspended", vendor_request_id: req }]);
    // Owner notice (19 §3): one tenant_lifecycle notification for the owner, naming the tenant only; the event carries states only.
    const notes = (await h.admin.query(`select type, recipient_role, branch_id, subject_kind, subject_id from notifications where tenant_id = $1`, [t])).rows;
    expect(notes).toEqual([{ type: "tenant_lifecycle", recipient_role: "owner", branch_id: null, subject_kind: "tenant_lifecycle", subject_id: t }]);
    const ev = (await h.admin.query(`select payload, staff_id from domain_events where tenant_id = $1 and type = 'TenantLifecycleChanged'`, [t])).rows;
    expect(ev).toEqual([{ payload: { from_state: "live", to_state: "suspended" }, staff_id: null }]);
    // Replay: nothing listed, nothing applied, no refusal recorded, no second notice.
    expect(await runLifecycleExecutor(exec)).toEqual({ applied: 0, refused: 0, failed: 0, skipped: 0 });
    expect(await consumeLog(req)).toEqual([{ outcome: "success", reason_code: null }]);
    expect((await h.admin.query(`select count(*)::int n from notifications where tenant_id = $1`, [t])).rows[0].n).toBe(1);
    // The console now shows it applied.
    const list = await listLifecycle(consoleDb, { token: finTok, ip: IP }, t);
    if (!list.ok) throw new Error(JSON.stringify(list));
    expect(list.data.rows).toMatchObject([{ id: req, state: "approved", consumed: true, blocked: null, applied_at: expect.any(String) }]);
  });

  it("two concurrent workers apply each request exactly once and record no refusal", async () => {
    const ts = [await clinic("live"), await clinic("live"), await clinic("suspended")];
    const reqs = [await approved("suspension", ts[0]), await approved("exit", ts[1]), await approved("reactivation", ts[2], PO, PO2)];
    for (let round = 0; round < 3; round++) {
      const [a, b] = await Promise.all([runLifecycleExecutor(exec), runLifecycleExecutor(exec2)]);
      expect(a.failed + b.failed + a.refused + b.refused).toBe(0);
      if (round === 0) expect(a.applied + b.applied).toBe(3);
      else expect(a.applied + b.applied).toBe(0);
    }
    expect([await state(ts[0]), await state(ts[1]), await state(ts[2])]).toEqual(["suspended", "exit", "live"]);
    for (const [i, r] of reqs.entries()) {
      expect(await consumeLog(r)).toEqual([{ outcome: "success", reason_code: null }]);
      expect((await events(ts[i])).filter((e) => e.vendor_request_id === r)).toHaveLength(1);
    }
  });

  it("never applies a pending, rejected, cancelled or billing request; another tenant and the tenant's other requests stay untouched", async () => {
    const t = await clinic("live");
    const other = await clinic("live");
    const pending = await requestVendorAction(op, caller(FIN), t, { kind: "suspension" }, "Masih menunggu persetujuan pemilik");
    const exit = await requestVendorAction(op, caller(FIN), t, { kind: "exit" }, "Ditolak oleh pemilik platform");
    expect(await decideVendorRequest(op, caller(PO), exit, false, "Belum perlu")).toBe("rejected");
    const fee = await requestVendorAction(op, caller(FIN), t, { kind: "server_fee_change", amountRupiah: 1_500_000, effectiveMonth: "2099-01" },
      "Biaya server naik tahun depan");
    expect(await decideVendorRequest(op, caller(PO), fee, true)).toBe("approved");
    const otherExit = await requestVendorAction(op, caller(FIN), other, { kind: "exit" }, "Klinik lain dibatalkan pengaju");
    expect((await cancelLifecycle(consoleDb, { token: finTok, ip: IP }, otherExit)).ok).toBe(true);
    const before = (await h.admin.query(`select id, state, consumed_at from vendor_requests where tenant_id in ($1, $2) order by id`, [t, other])).rows;
    expect((await exec.query(`select id from vendor_lifecycle_due(100)`)).rows).toEqual([]);
    expect(await runLifecycleExecutor(exec)).toEqual({ applied: 0, refused: 0, failed: 0, skipped: 0 });
    expect(await state(t)).toBe("live");
    expect(await state(other)).toBe("live");
    expect((await h.admin.query(`select id, state, consumed_at from vendor_requests where tenant_id in ($1, $2) order by id`, [t, other])).rows).toEqual(before);
    for (const id of [pending, exit, fee, otherExit]) expect(await consumeLog(id)).toEqual([]);
    // Applying one tenant's request leaves the other tenant and the tenant's billing request as they were.
    expect(await decideVendorRequest(op, caller(PO), pending, true)).toBe("approved");
    expect(await runLifecycleExecutor(exec)).toEqual({ applied: 1, refused: 0, failed: 0, skipped: 0 });
    expect(await state(t)).toBe("suspended");
    expect(await state(other)).toBe("live");
    expect(await events(other)).toEqual([]);
    expect(await consumedAt(fee)).toBeNull();
    expect((await h.admin.query(`select count(*)::int n from notifications where tenant_id = $1`, [other])).rows[0].n).toBe(0);
  });

  it("a refused request (approver no longer active) is recorded once, never retried, and the console says why", async () => {
    const t = await clinic("live");
    const req = await approved("suspension", t, FIN, PO3);
    await updateVendorStaff(op, caller(PO), PO3Id, ["platform_owner"], "suspended");
    expect(await runLifecycleExecutor(exec)).toEqual({ applied: 0, refused: 1, failed: 0, skipped: 0 });
    expect(await runLifecycleExecutor(exec)).toEqual({ applied: 0, refused: 0, failed: 0, skipped: 0 });
    expect(await consumeLog(req)).toEqual([{ outcome: "denied", reason_code: "approver_inactive" }]);
    expect(await state(t)).toBe("live");
    const list = await listLifecycle(consoleDb, { token: finTok, ip: IP }, t);
    if (!list.ok) throw new Error(JSON.stringify(list));
    expect(list.data.rows).toMatchObject([{ id: req, consumed: false, blocked: "approver_inactive", applied_at: null }]);
    await updateVendorStaff(op, caller(PO), PO3Id, ["platform_owner"], "active");
  });

  it("an approved request whose tenant changed state after it was made is not listed; the console marks it superseded", async () => {
    const t = await clinic("live");
    const sus = await approved("suspension", t);
    const ex = await approved("exit", t);
    // Exit first (applied directly, as a second worker would), then the suspension is no longer a step from `exit`.
    expect((await exec.query(`select id from vendor_lifecycle_due(100, $1)`, [ex])).rows).toEqual([{ id: ex }]);
    const c = await exec.connect();
    try {
      await c.query("begin");
      await c.query(`select tenant_lifecycle_apply_request($1, 'exit', $2, 'lifecycle.worker')`, [ex, t]);
      await c.query("commit");
    } finally {
      c.release();
    }
    expect((await exec.query(`select id from vendor_lifecycle_due(100)`)).rows).toEqual([]);
    expect(await runLifecycleExecutor(exec)).toEqual({ applied: 0, refused: 0, failed: 0, skipped: 0 });
    const list = await listLifecycle(consoleDb, { token: finTok, ip: IP }, t);
    if (!list.ok) throw new Error(JSON.stringify(list));
    expect(list.data.rows.find((r) => r.id === sus)).toMatchObject({ consumed: false, blocked: "superseded" });
    expect(list.data.rows.find((r) => r.id === ex)).toMatchObject({ consumed: true, blocked: null });
  });

  it("review W4 F1: a stale approved suspension never fires after a reactivation (superseded is terminal, also at the apply point)", async () => {
    const t = await clinic("live");
    const s1 = await approved("suspension", t);
    const s2 = await approved("suspension", t); // a second approval while S1 waits: nothing refuses it upstream
    expect(await runLifecycleExecutor(exec)).toEqual({ applied: 1, refused: 0, failed: 0, skipped: 1 });
    expect(await state(t)).toBe("suspended");
    expect(await consumedAt(s1)).not.toBeNull();
    const re = await approved("reactivation", t, PO, PO2);
    expect(await runLifecycleExecutor(exec)).toEqual({ applied: 1, refused: 0, failed: 0, skipped: 0 });
    expect(await state(t)).toBe("live");
    // The step "live → suspended" is valid again, but S2 predates two changes: never applied, on any later run.
    for (let i = 0; i < 2; i++) expect(await runLifecycleExecutor(exec)).toEqual({ applied: 0, refused: 0, failed: 0, skipped: 0 });
    expect(await state(t)).toBe("live");
    expect(await consumedAt(s2)).toBeNull();
    expect(await consumeLog(s2)).toEqual([]);
    expect((await events(t)).map((e) => e.vendor_request_id)).toEqual([s1, re]);
    // A direct executor call is refused at the apply point too, and consumes nothing.
    const c = await exec.connect();
    try {
      await c.query("begin");
      await expect(c.query(`select tenant_lifecycle_apply_request($1, 'suspension', $2, 'lifecycle.worker')`, [s2, t]))
        .rejects.toMatchObject({ code: "42501", message: expect.stringContaining("(superseded)") });
      await c.query("rollback");
    } finally {
      c.release();
    }
    expect(await consumedAt(s2)).toBeNull();
    const list = await listLifecycle(consoleDb, { token: finTok, ip: IP }, t);
    if (!list.ok) throw new Error(JSON.stringify(list));
    expect(list.data.rows.find((r) => r.id === s2)).toMatchObject({ consumed: false, blocked: "superseded" });
  });

  it("re-review RR1: an exit requested and approved while a suspension is still in flight is superseded once it commits", async () => {
    const t = await clinic("live");
    const s1 = await approved("suspension", t);
    // Transaction T (the worker applying S1) has started, so its now() — the event's `at` — is fixed before the exit exists; it then
    // waits (here: the test holds it), as a worker does on the staff_access lock or the tenant row lock (the reviewer's R2 interleaving).
    const T = testClient({ connectionString: execUrl });
    await T.connect();
    try {
      await T.query("begin");
      await T.query("select now()");
      await new Promise((r) => setTimeout(r, 50));
      // Meanwhile the exit is requested and approved through the console: the clinic still reads live, nothing blocks.
      const r = await requestLifecycle(consoleDb, { token: finTok, ip: IP }, t, "exit", "Klinik meminta keluar dari layanan");
      if (!r.ok) throw new Error(JSON.stringify(r));
      const d = await decideLifecycle(consoleDb, { token: poTok, ip: IP }, r.data.id, true, "");
      if (!d.ok) throw new Error(JSON.stringify(d));
      const e = r.data.id;
      // T now applies S1 and commits: its event `at` is earlier than the exit's requested_at and decided_at (why a timestamp failed).
      expect((await T.query(`select tenant_lifecycle_apply_request($1, 'suspension', $2, 'lifecycle.worker') as s`, [s1, t])).rows[0].s).toBe("suspended");
      await T.query("commit");
      const times = (await h.admin.query(`select (select max(at) from tenant_lifecycle_events where tenant_id = $1) < q.requested_at as earlier
        from vendor_requests q where q.id = $2`, [t, e])).rows[0];
      expect(times.earlier).toBe(true);
      expect(await state(t)).toBe("suspended");
      // The exit was made against the version before S1: never listed, never applied, refused at the apply point.
      expect((await exec.query(`select id from vendor_lifecycle_due(100, $1)`, [e])).rows).toEqual([]);
      expect(await runLifecycleExecutor(exec)).toEqual({ applied: 0, refused: 0, failed: 0, skipped: 0 });
      const c = await exec.connect();
      try {
        await c.query("begin");
        await expect(c.query(`select tenant_lifecycle_apply_request($1, 'exit', $2, 'lifecycle.worker')`, [e, t]))
          .rejects.toMatchObject({ code: "42501", message: expect.stringContaining("(superseded)") });
        await c.query("rollback");
      } finally {
        c.release();
      }
      expect(await state(t)).toBe("suspended");
      expect(await consumedAt(e)).toBeNull();
      const list = await listLifecycle(consoleDb, { token: finTok, ip: IP }, t);
      if (!list.ok) throw new Error(JSON.stringify(list));
      expect(list.data.rows.find((r) => r.id === e)).toMatchObject({ consumed: false, blocked: "superseded" });
      // A request made after the commit is against the new version and applies (suspended → exit).
      const e2 = await approved("exit", t);
      expect(await runLifecycleExecutor(exec)).toEqual({ applied: 1, refused: 0, failed: 0, skipped: 0 });
      expect(await state(t)).toBe("exit");
      expect(await consumedAt(e2)).not.toBeNull();
    } finally {
      await T.end();
    }
  });

  it("re-review RR1: the version is stamped on insert and immutable", async () => {
    const t = await clinic("live");
    const s1 = await approved("suspension", t);
    expect((await h.admin.query(`select lifecycle_seq from vendor_requests where id = $1`, [s1])).rows[0].lifecycle_seq).toBe("0");
    // The history guard alone would allow this update (an execution); the version trigger refuses the changed version.
    await expect(h.admin.query(`update vendor_requests set lifecycle_seq = 99, consumed_at = now() where id = $1`, [s1]))
      .rejects.toMatchObject({ code: "42501", message: "a vendor request is immutable" });
    expect(await runLifecycleExecutor(exec)).toMatchObject({ applied: 1 });
    const seq = (await h.admin.query(`select max(seq) m from tenant_lifecycle_events where tenant_id = $1`, [t])).rows[0].m;
    const re = await approved("reactivation", t, PO, PO2);
    expect((await h.admin.query(`select lifecycle_seq from vendor_requests where id = $1`, [re])).rows[0].lifecycle_seq).toBe(String(seq));
    expect(await runLifecycleExecutor(exec)).toMatchObject({ applied: 1 });
    expect(await state(t)).toBe("live");
  });

  it("review W4 F1: two approvals of different edges apply in approval order; the later one is superseded, whichever it is", async () => {
    for (const [first, second, end] of [["suspension", "exit", "suspended"], ["exit", "suspension", "exit"]] as const) {
      const t = await clinic("live");
      const a = await approved(first, t);
      const b = await approved(second, t);
      expect(await runLifecycleExecutor(exec)).toEqual({ applied: 1, refused: 0, failed: 0, skipped: 1 });
      expect(await runLifecycleExecutor(exec)).toEqual({ applied: 0, refused: 0, failed: 0, skipped: 0 });
      expect(await state(t)).toBe(end);
      expect(await consumedAt(a)).not.toBeNull();
      expect(await consumedAt(b)).toBeNull();
      expect((await events(t)).map((e) => e.vendor_request_id)).toEqual([a]);
    }
  });

  it("the reader is executor-only: the clinic app and the vendor console cannot list or apply requests (TEN-2 negative)", async () => {
    const t = await clinic("live");
    const req = await approved("suspension", t);
    await expect(app.query(`select * from vendor_lifecycle_due(10)`)).rejects.toMatchObject({ code: "42501" });
    await expect(consoleDb.query(`select * from vendor_lifecycle_due(10)`)).rejects.toMatchObject({ code: "42501" });
    await expect(app.query(`select tenant_lifecycle_apply_request($1, 'suspension', $2, 'lifecycle.worker')`, [req, t])).rejects.toMatchObject({ code: "42501" });
    // A request id of one tenant paired with another tenant is refused by consume (not_found) and recorded without that tenant.
    const other = await clinic("live");
    const c = await exec.connect();
    try {
      await c.query("begin");
      await expect(c.query(`select tenant_lifecycle_apply_request($1, 'suspension', $2, 'lifecycle.worker')`, [req, other])).rejects.toMatchObject({ code: "42501" });
      await c.query("rollback");
    } finally {
      c.release();
    }
    expect(await state(other)).toBe("live");
    // Clean up: the worker applies it to its own tenant.
    expect(await runLifecycleExecutor(exec)).toMatchObject({ applied: 1, failed: 0 });
    expect(await state(t)).toBe("suspended");
  });

  it("the worker cycle runs the job only with an executor pool", async () => {
    const t = await clinic("live");
    await approved("suspension", t);
    const cfg = { ...parseWorkerConfig({ WORKER_ONCE: "1" }), heartbeatFile: null };
    const st = () => ({ tick: 0, lastMaintenanceAt: 0, lastDailyAt: 0, forceAll: true });
    await runWorkerCycle(app, cfg, st());
    expect(await state(t)).toBe("live");
    const s = await runWorkerCycle(app, cfg, st(), exec);
    expect(s.errors.filter((e) => e.job === "vendor.lifecycle")).toEqual([]);
    expect(await state(t)).toBe("suspended");
  });
});
