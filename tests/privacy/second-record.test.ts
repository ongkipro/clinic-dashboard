// HYG-AUDIT-96, three presses of one form against the real database, on six commands whose table has no guard of its own (a second key
// writes a second row): Salinan Rekam Medis, Catat Kebocoran, Catat Permintaan, Salinan siap tanggal, Mulai Ekspor, Catat Biaya.
//   press 1 commits, the answer is lost   press 2 is refused before the database   press 3 is the same request again: one row, not two
// The forms draw a new key when n of the answer moves (form-key.tsx, form-sheet.tsx); Salinan Rekam Medis decides in the browser, so its own
// submit handler runs here against its route. A key kept after a refusal takes a changed answer as long as it wrote nothing; once it wrote, other
// content is a conflict that says so. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import type { TenantContext } from "../../src/db/rls/context";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

const io = vi.hoisted(() => ({ ctx: null as unknown, pool: null as unknown, blocked: false, stale: false, proof: true, lost: false, cells: null as unknown[] | null, at: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); }, usePathname: () => "/", useRouter: () => ({}) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({ stepUp: async () => (io.proof ? stepUpForTests() : null), freshStepUp: async () => null }) }));
vi.mock("../../src/modules/org/context/store", () => ({
  CONTEXT_COOKIE: "clinic_context", appPool: async () => io.pool,
  requestContext: async () => (io.blocked ? { kind: "blocked" } : { kind: "ok", active: { context: io.ctx } }),
}));
vi.mock("../../src/modules/org/context/context", async (orig) => ({ ...(await orig<object>()), staleContext: () => io.stale }));
// io.lost: the transaction commits, the answer does not come back
vi.mock("../../src/db/rls/context", async (orig) => {
  const real = await orig<typeof import("../../src/db/rls/context")>();
  const withTenantContext: typeof real.withTenantContext = async (...a) => {
    const r = await real.withTenantContext(...a);
    if (io.lost) throw new Error("Connection terminated unexpectedly");
    return r;
  };
  return { ...real, withTenantContext };
});
// io.cells: the state of the one component this file calls by hand (no DOM library in this repo)
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  const useState = (init?: unknown) => {
    if (!io.cells) return r.useState(init);
    const [cells, i] = [io.cells, io.at++];
    if (i === cells.length) cells.push(typeof init === "function" ? (init as () => unknown)() : init);
    return [cells[i], (v: unknown) => { cells[i] = v; }];
  };
  return { ...r, useState };
});

const { APP_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { logDsr, verifyDsrIdentity } = await import("../../src/modules/privacy/requests");
const { STALE_CONTEXT } = await import("../../src/modules/org/context/context");
const { recordBreachAction } = await import("../../src/app/(app)/privasi/actions");
const { copyReadyAction, logDsrAction } = await import("../../src/app/(app)/privasi/permintaan/actions");
const { recordAction: recordExpenseAction } = await import("../../src/app/(app)/keuangan/biaya/actions");
const { requestExportAction } = await import("../../src/app/(app)/ekspor/actions");
const { POST } = await import("../../src/app/(app)/pasien/[id]/salinan/route");
const { RecordCopy } = await import("../../src/app/(app)/pasien/[id]/forms");

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let tenantId: string; let branch: string; let patient: string;
let OWN: TenantContext; let RO: TenantContext;
let n = 0;

async function person(role: Role, active?: string): Promise<TenantContext> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`dua${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf Dua ${n}` });
  const rid = await assignRole(h.admin, { tenantId, staffId, role });
  if (active) await assignBranch(h.admin, { tenantId, staffRoleId: rid, branchId: active });
  return resolveContext(app, acc, { tenantId, actingRole: role, activeBranchId: active });
}
const count = async (table: string) => (await h.admin.query(`select count(*)::int as n from ${table} where tenant_id = $1`, [tenantId])).rows[0].n as number;
const last = async (table: string, column: string, by: string) => (await h.admin.query(`select ${column}::text as v from ${table} where tenant_id = $1 order by ${by} desc limit 1`, [tenantId])).rows[0].v as string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Tiga Tekan Sintetis', 'emkm')`, [tenantId]);
  branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'D1', 'Kemang', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  OWN = await person("owner"); RO = await person("records_officer", branch);
  patient = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-000001', 'Pasien Sintetis', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'records_officer') returning id`,
    [tenantId, branch, RO.staffId])).rows[0].id as string;
  await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4)`, [tenantId, branch, patient, RO.staffId]);
});
afterAll(async () => {
  await owner?.end();
  await app?.end();
  await h?.close();
});
beforeEach(() => {
  Object.assign(io, { blocked: false, stale: false, proof: true, lost: false, cells: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

type Answer = { error?: string; ok?: string; n?: number };
type Fields = Record<string, string>;
type Form = (change?: Fields) => Promise<Answer>;
// A form with a server action: its key is drawn again exactly when n moves.
function actionForm(act: (p: Answer, f: FormData) => Promise<Answer>, fields: Fields): Form {
  let [state, key]: [Answer, string] = [{}, crypto.randomUUID()];
  return async (change = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ key, ...fields, ...change })) f.set(k, v);
    const s = await act(state, f).catch((e: Error): Answer => {
      if (!/^redirect .*baru=1$/.test(e.message)) throw e;
      return { ok: "saved, and on to its page" }; // Catat Biaya answers a saved form with another page
    });
    if ((s.n ?? 0) !== (state.n ?? 0)) key = crypto.randomUUID();
    return (state = s);
  };
}
// Salinan Rekam Medis: the component's own submit handler, its fetch answered by the route.
function copyForm(fields: Fields): Form {
  const cells: unknown[] = [];
  type El = { props?: { name?: string; value?: string; children?: unknown; onSubmit?: (e: unknown) => Promise<void>; answer?: Answer } };
  const draw = () => {
    [io.cells, io.at] = [cells, 0];
    try { return RecordCopy({ ctx: {} as never, patient }) as unknown as El; } finally { io.cells = null; }
  };
  const all = (x: unknown): El[] => (Array.isArray(x) ? x.flatMap(all) : x && typeof x === "object" ? [x as El, ...all((x as El).props?.children)] : []);
  return async (change = {}) => {
    const typed = { ...fields, ...change };
    // Alasan permintaan is the one controlled text field; it starts empty
    const at = cells.length ? cells.findIndex((_, i) => i === 3) : (draw(), 3);
    cells[at] = typed.reason;
    const form = draw();
    const key = all(form).find((e) => e.props?.name === "key")!.props!.value!;
    const Real = globalThis.FormData;
    vi.stubGlobal("FormData", class extends Real { constructor(from?: Fields) { super(); for (const [k, v] of Object.entries(from ?? {})) this.set(k, v); } });
    vi.stubGlobal("fetch", async (href: string, init: { body: FormData }) =>
      POST(new Request(`http://klinik.test${href}`, { method: "POST", headers: { origin: "http://klinik.test", host: "klinik.test" }, body: init.body }), { params: Promise.resolve({ id: patient }) } as never));
    vi.stubGlobal("document", { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } });
    try {
      await form.props!.onSubmit!({ preventDefault() {}, currentTarget: { key, ...typed } });
    } finally {
      vi.unstubAllGlobals();
    }
    return all(draw()).find((e) => e.props?.answer)!.props!.answer!;
  };
}

const wib = (ms: number) => new Date(Date.now() + ms + 7 * 3_600_000).toISOString().slice(0, 16);
const HOUR = 3_600_000;
const file = (content: string) => new File([content], "nota.pdf", { type: "application/pdf" }) as unknown as string; // FormData takes it as it is
type Case = {
  name: string; table: string; who: () => TenantContext; open: () => Promise<Form>;
  bad?: Fields; other?: Fields; stored?: { column: string; by: string; as: (other: Fields) => string }; between?: () => Promise<unknown>;
};
const CASES: Case[] = [
  { name: "Salinan Rekam Medis", table: "record_copy_requests", who: () => RO, open: async () => copyForm({ reason: "Berobat di luar kota" }),
    bad: { reason: "x".repeat(301) }, other: { reason: "Pindah ke dokter lain" }, stored: { column: "reason", by: "requested_at", as: (o) => o.reason } },
  { name: "Catat Kebocoran", table: "breaches", who: () => OWN,
    open: async () => actionForm(recordBreachAction, { aware_at: wib(-HOUR), affected_count: "5", data_categories: "Nama, nomor HP", description: "Laptop staf hilang di perjalanan." }),
    bad: { affected_count: "-1" }, other: { affected_count: "7" }, stored: { column: "affected_count", by: "created_at", as: (o) => o.affected_count } },
  { name: "Catat Permintaan", table: "data_subject_requests", who: () => OWN,
    open: async () => actionForm(logDsrAction, { requester_kind: "patient", right: "access", channel: "in_person", received_at: wib(-HOUR), confirm_received_at: "on" }),
    bad: { received_at: "" }, other: { channel: "email" }, stored: { column: "channel", by: "created_at", as: (o) => o.channel } },
  { name: "Salinan siap tanggal", table: "record_copy_ready_dates", who: () => OWN,
    open: async () => {
      const id = await withTenantContext(app, OWN, async (db) => {
        const r = await logDsr(db, crypto.randomUUID(), { patientId: patient, requester: "patient", right: "access", channel: "in_person", receivedAt: new Date(Date.now() - HOUR) });
        await verifyDsrIdentity(db, r.id, "ktp_in_person");
        return r.id;
      });
      return actionForm(copyReadyAction, { id, branch, ready_on: wib(48 * HOUR).slice(0, 10) });
    },
    bad: { ready_on: "" }, other: { ready_on: wib(72 * HOUR).slice(0, 10) }, stored: { column: "ready_on", by: "set_at", as: (o) => o.ready_on } },
  // While the first export is queued or running the database holds a second one back; here the worker is done with it before the third press.
  { name: "Mulai Ekspor", table: "tenant_exports", who: () => OWN, open: async () => actionForm(requestExportAction, { totp_code: "123456" }),
    between: () => h.admin.query(`update tenant_exports set state = 'running', generation = 1, attempts = 1, started_at = now(), lease_until = now() + interval '1 minute' where state = 'queued'`)
      .then(() => h.admin.query(`update tenant_exports set state = 'failed', lease_until = null, error_code = 'uji' where state = 'running'`)) },
  // The browser empties a file field after every answer, so press 2 chooses the receipt again: here a file that is no photo and no PDF.
  { name: "Catat Biaya", table: "expenses", who: () => OWN,
    open: async () => {
      const category = (await h.admin.query(`insert into expense_categories (tenant_id, name, created_by, updated_by) values ($1, $2, $3, $3) returning id`, [tenantId, `Internet ${++n}`, OWN.staffId])).rows[0].id as string;
      return actionForm(recordExpenseAction, { branch, category, date: wib(0).slice(0, 10), amount: "250000", funding: "bank", description: "Tagihan internet", receipt: file("%PDF-1.4 nota") });
    },
    bad: { receipt: file("bukan foto") }, other: { amount: "275000" }, stored: { column: "amount", by: "recorded_at", as: (o) => o.amount } },
];

describe.each(CASES)("$name", (c) => {
  const refusals: [string, () => void, Fields?][] = [
    ["a blocked role", () => { io.blocked = true; }],
    ["a context switched in another tab", () => { io.stale = true; }],
    c.bad ? ["an invalid field", () => {}, c.bad] : ["a wrong authenticator code", () => { io.proof = false; }],
  ];
  it.each(refusals)("three presses write one record: %s", async (_name, refuse, bad) => {
    io.ctx = c.who();
    await c.between?.(); // what a failed case left in the queue
    const press = await c.open();
    const before = await count(c.table);
    io.lost = true;
    expect((await press()).error).toMatch(/belum pasti/);
    expect(await count(c.table)).toBe(before + 1);
    io.lost = false;
    await c.between?.();
    refuse();
    const refused = await press(bad);
    expect(refused.error).toBeTruthy();
    expect(refused.error).not.toMatch(/belum pasti/);
    Object.assign(io, { blocked: false, stale: false, proof: true });
    const third = await press();
    expect([await count(c.table), third.error, typeof third.ok]).toEqual([before + 1, undefined, "string"]);
  });

  it.runIf(c.other)("a changed answer: taken when the refused key wrote nothing, a plain conflict when it wrote", async () => {
    io.ctx = c.who();
    const { other, stored } = c as Required<Case>;
    const fresh = await c.open();
    let rows = await count(c.table);
    io.stale = true;
    expect((await fresh()).error).toBe(STALE_CONTEXT);
    io.stale = false;
    expect((await fresh(other)).ok).toBeTruthy();
    expect([await count(c.table), await last(c.table, stored.column, stored.by)]).toEqual([rows + 1, stored.as(other)]);

    const written = await c.open();
    rows = await count(c.table);
    io.lost = true;
    await written();
    io.lost = false;
    const was = await last(c.table, stored.column, stored.by);
    // twice: the conflict keeps the key too, or the second press would store the request again
    for (let i = 0; i < 2; i++) expect(await written(other)).toMatchObject({ error: expect.stringMatching(/sudah (dikirim|terkirim) dengan (isi|alasan) lain. Muat ulang/) });
    expect([await count(c.table), await last(c.table, stored.column, stored.by)]).toEqual([rows + 1, was]);
  });
});
