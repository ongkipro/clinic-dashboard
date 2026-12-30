// A record beside its list (list-record.tsx, ADAPTIVE.md section 13) against PostgreSQL: the frame gives the record's own page and the list
// slot, and adds no right of its own. For each area with a list slot: who may read it sees the record; the wrong role, a colleague of another
// branch (or another person, for one's own requests) and another clinic are refused, with the words an unknown address gets; the slot shows
// them nothing of the record either; and the page writes the same audit rows whether or not the list stands beside it. The request layer is
// replaced, the pages, readers and database are real. Each record is the one its isolation case seeds (tests/isolation/cases). Synthetic data (MIG-2).
import { readdirSync } from "node:fs";
import type pg from "pg";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import type { IsolationCase, IsolationEnv } from "../isolation/case";
import { createHarness, type Harness, testPool } from "../rls/harness";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown, branches: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); }, unstable_rethrow: () => undefined,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
  useSelectedLayoutSegment: () => null, useSelectedLayoutSegments: () => [], useParams: () => ({}),
}));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => io.pool,
  requestContext: async () => (io.ctx ? { kind: "ok", accountId: "", sessionId: "", selection: {}, active: { clinic: { name: "PT Uji Sintetis" }, context: io.ctx, branches: io.branches, memberships: [], roles: [] } } : { kind: "blocked" }),
}));

const { setKekRingForTests } = await import("../../src/lib/keys/runtime");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { requestApproval } = await import("../../src/modules/approvals/approvals");
const { reportIncident } = await import("../../src/modules/safety/safety");
const { createLead } = await import("../../src/modules/crm/leads/leads");
process.env.DEPLOY_ENV = "local";

type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE: Role[] = ["owner", "finance", "admin_pusat", "purchasing", "auditor", "marketing", "central_cs"];
const NOBODY = "01900000-0000-7000-8000-000000000000";
let h: Harness; let app: pg.Pool; let owner: pg.Pool;
let A = ""; let B = ""; let b1 = ""; let b2 = ""; let c1 = ""; let n = 0;
const key = () => crypto.randomUUID();
const one = async (sql: string, args: unknown[] = [A]) => {
  const r = (await h.admin.query(sql, args)).rows[0] as { id: string; mark: string } | undefined;
  if (!r) throw new Error(`no row: ${sql}`);
  return r;
};

// The record of an area as its isolation case seeds it, in the clinic of this test.
async function seeded(file: string, route: string): Promise<void> {
  const { default: cases } = (await import(`../isolation/cases/${file}.cases.ts`)) as { default: IsolationCase[] };
  const c = cases.find((x) => x.kind === "route" && x.id === route);
  if (!c) throw new Error(`no isolation case ${route}`);
  const me = { tenantId: A, branchId: b1, legalName: "PT Uji Sintetis" };
  const env: IsolationEnv = { app, owner, actor: me, victim: me, victimSecret: () => undefined };
  await c.run(env);
}
const from = async (file: string, route: string, sql: string) => (await seeded(file, route), one(sql));

const known = new Map<string, P>();
async function person(tenantId: string, role: Role, branch: string, again = ""): Promise<P> {
  const k = `${tenantId}:${role}:${WIDE.includes(role) ? "" : branch}:${again}`;
  if (known.has(k)) return known.get(k)!;
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`beside${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf Uji ${n}` });
  const rid = await assignRole(h.admin, { tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId, staffRoleId: rid, branchId: branch });
  const p = { acc, staffId, tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
  known.set(k, p);
  return p;
}
const contextOf = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await contextOf(p), fn);

type Node = React.ReactElement;
const clean = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
// What a person reads, or the refusal the page ends in ("404").
async function shown(p: P, make: () => Node): Promise<string> {
  io.ctx = await contextOf(p);
  io.branches = p.branch ? [{ id: p.branch, name: "Cabang" }] : (await h.admin.query(`select id, name from branches where tenant_id = $1`, [p.tenantId])).rows;
  let failed: unknown;
  try {
    const stream = await renderToReadableStream(make(), { onError: (e) => { failed ??= e; } });
    await stream.allReady;
    const html = await new Response(stream).text();
    if (failed) throw failed;
    return clean(html);
  } catch (e) {
    const m = (failed ?? e) as Error;
    if (m.message === "404") return "404";
    throw m;
  }
}
// The audit rows the clinic gained, as facts: who, what, on which record, and how it ended.
async function audited<R>(tenantId: string, fn: () => Promise<R>): Promise<{ out: R; rows: string[] }> {
  const last = (await h.admin.query(`select coalesce(max(seq), 0)::text as s from audit_events where tenant_id = $1`, [tenantId])).rows[0].s as string;
  const out = await fn();
  const { rows } = await h.admin.query(
    `select concat_ws(' ', action, object_kind, object_id, outcome, reason_code, acting_role, staff_id) as r from audit_events where tenant_id = $1 and seq > $2 order by seq`, [tenantId, last]);
  return { out, rows: rows.map((x) => x.r as string) };
}

type Area = {
  path: string; param?: string;
  right: Role; wrongRole: Role; // one role that reads the area, one that does not
  other?: Role | "self"; // a colleague of another branch with a role that reads the area; "self": the same role and branch, another person
  record: () => Promise<{ id: string; mark: string }>; // the record and a word only it holds
  read?: true; // opening it is a clinical read, which the audit log keeps
};
const areas: Area[] = [
  { path: "keluhan", right: "doctor", wrongRole: "marketing", other: "doctor", read: true, record: () => from("keluhan", "/keluhan/[id]", `select id, summary as mark from complaint_tasks where tenant_id = $1 and kind = 'klinis' order by id desc limit 1`) },
  { path: "keluhan/insiden", right: "facility_head", wrongRole: "records_officer", other: "facility_head", read: true, record: async () => { // one that names a patient: only that is a clinical read
    const p = await from("pasien-profil", "/pasien/[id]", `select id, full_name as mark from patients where tenant_id = $1 order by id desc limit 1`);
    const { incidentId } = await as(await person(A, "nurse", b1), (db) => reportIncident(db, key(), b1,
      { classification: "knc", occurredAt: new Date().toISOString(), summary: "Label toner hampir tertukar", immediateResponse: "Ditangani", patientId: p.id }));
    return { id: incidentId, mark: "Label toner hampir tertukar" };
  } },
  { path: "keuangan/biaya", right: "finance", wrongRole: "doctor", other: "manager", record: () => from("biaya", "/keuangan/biaya/[id]", `select id, description as mark from expenses where tenant_id = $1 order by id desc limit 1`) },
  { path: "lead", right: "central_cs", wrongRole: "doctor", other: "manager", record: async () => {
    const { leadId } = await as(await person(A, "central_cs", b1), (db) => createLead(db, key(), { source: "phone", branchId: b1, contactName: "Lina Sintetis", contactPhone: "+628112280099" }));
    return { id: leadId, mark: "Lina Sintetis" };
  } },
  { path: "pasien", right: "fo_cashier", wrongRole: "purchasing", record: () => from("pasien-profil", "/pasien/[id]", `select id, full_name as mark from patients where tenant_id = $1 order by id desc limit 1`) },
  { path: "pembelian/po", right: "purchasing", wrongRole: "doctor", other: "manager", record: () => from("pembelian", "/pembelian/po/[id]", `select id, number as mark from purchase_orders where tenant_id = $1 order by id desc limit 1`) },
  { path: "pembelian/utang", right: "finance", wrongRole: "doctor", other: "manager", record: () => from("pembelian", "/pembelian/utang/[id]", `select id, number as mark from supplier_invoices where tenant_id = $1 order by id desc limit 1`) },
  { path: "permintaan", right: "doctor", wrongRole: "fo_cashier", other: "doctor", read: true, record: () => from("permintaan", "/permintaan/[id]", `select id, reason as mark from clinical_requests where tenant_id = $1 order by id desc limit 1`) },
  { path: "persetujuan", right: "owner", wrongRole: "fo_cashier", other: "manager", record: () => asked("Alasan sintetis pengembalian") },
  { path: "piutang", param: "receivableId", right: "fo_cashier", wrongRole: "doctor", other: "fo_cashier", record: () => from("piutang", "/piutang/[receivableId]",
    `select r.id, p.full_name as mark from receivables r join patients p on p.tenant_id = r.tenant_id and p.id = r.patient_id where r.tenant_id = $1 order by r.id desc limit 1`) },
  { path: "privasi/calon-pasien", right: "owner", wrongRole: "manager", record: () => from("privasi-calon-pasien", "/privasi/calon-pasien/[id]", `select id, '811-2280' as mark from contact_clearings where tenant_id = $1 order by id desc limit 1`) },
  { path: "privasi/permintaan", right: "owner", wrongRole: "manager", record: () => from("privasi-permintaan", "/privasi/permintaan/[id]",
    `select d.id, p.mrn as mark from data_subject_requests d join patients p on p.tenant_id = d.tenant_id and p.id = d.patient_id where d.tenant_id = $1 order by d.id desc limit 1`) },
  { path: "staf", right: "owner", wrongRole: "finance", other: "manager", record: async () => {
    const p = await person(A, "nurse", b1, "rekan");
    return one(`select id, display_name as mark from staff where tenant_id = $1 and id = $2`, [A, p.staffId]);
  } },
  { path: "templat/surat", right: "doctor", wrongRole: "fo_cashier", other: "doctor", read: true, record: () => from("templat", "/templat/surat/[id]",
    `select l.id, p.full_name as mark from medical_letters l join patients p on p.tenant_id = l.tenant_id and p.id = l.patient_id where l.tenant_id = $1 order by l.id limit 1`) },
  { path: "saya/permintaan", right: "fo_cashier", wrongRole: "fo_cashier", other: "self", record: () => asked("Alasan sintetis milik sendiri") },
];
// A request for approval that the front desk of the first branch sends.
async function asked(reason: string) {
  const id = await as(await person(A, "fo_cashier", b1), (db) => requestApproval(db, { type: "refund_exception", subjectKind: "refund", subjectId: key(), reason }));
  return { id, mark: reason };
}

const APP = "../../src/app/(app)";
const load = async (path: string, file: string) => ((await import(/* @vite-ignore */ `${APP}/${path}/${file}.tsx`)) as { default: (x: unknown) => Node }).default;
async function parts(a: Area) {
  const [page, list, beside] = await Promise.all([load(a.path, `[${a.param ?? "id"}]/page`), load(a.path, "@daftar/page"), load(a.path, "@daftar/default")]);
  return {
    page: (id: string) => page({ params: Promise.resolve({ [a.param ?? "id"]: id }), searchParams: Promise.resolve({}) }),
    list: () => list({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }),
    beside: () => beside({}),
  };
}

async function clinic(name: string): Promise<{ id: string; branch: () => Promise<string> }> {
  const id = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [id, name]);
  let k = 0;
  return { id, branch: async () => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [id, `CAB0${++k}`, `${name} ${k}`])).rows[0].id as string };
}
beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 9)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  const [x, y] = [await clinic("PT Uji Sintetis"), await clinic("PT Lain Sintetis")];
  [A, b1, b2, B, c1] = [x.id, await x.branch(), await x.branch(), y.id, await y.branch()];
});
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end().catch(() => {}); await owner?.end().catch(() => {}); await h?.close().catch(() => {});
});

describe("a record beside its list", () => {
  it("covers every address that has a list slot", () => {
    const root = new URL("../../src/app/(app)/", import.meta.url).pathname;
    const slots = readdirSync(root, { recursive: true, withFileTypes: true }).filter((d) => d.isDirectory() && d.name === "@daftar").map((d) => decodeURIComponent(d.parentPath).slice(decodeURIComponent(root).length));
    expect(areas.map((a) => a.path).sort()).toEqual(slots.sort());
  });

  it.each(areas.map((a) => [a.path, a] as const))("%s: the permission, refusal and audit rows of its own page", async (_, a) => {
    const rec = await a.record();
    const { page, list, beside } = await parts(a);
    const right = await person(A, a.right, b1);

    // Who may read it: the record, and the same rows with the list beside it as the two write alone.
    const alone = await audited(A, () => shown(right, () => page(rec.id)));
    expect(alone.out).toContain(rec.mark);
    expect(alone.rows.filter((x) => x.startsWith("clinical_read") && x.includes(rec.id))).toHaveLength(a.read ? 1 : 0);
    const slot = await audited(A, () => shown(right, beside));
    const both = await audited(A, async () => [await shown(right, beside), await shown(right, () => page(rec.id))]);
    expect(both.out[1]).toBe(alone.out);
    expect([...both.rows].sort()).toEqual([...slot.rows, ...alone.rows].sort());
    // The list opens no record by itself, on its own address or beside one.
    const own = await audited(A, () => shown(right, list));
    expect(slot.rows).toEqual(own.rows);
    expect(slot.rows.filter((x) => x.includes(rec.id))).toEqual([]);

    // Who may not: the answer of an unknown address (or the refusal of the area), never the record, in either place.
    const refuse = async (p: P, tenantId: string) => {
      const r = await audited(tenantId, () => shown(p, () => page(rec.id)));
      expect(r.out).not.toContain(rec.mark);
      expect(r.out).toBe(await shown(p, () => page(NOBODY)));
      expect(await shown(p, beside)).not.toContain(rec.mark);
      expect(await shown(p, list)).not.toContain(rec.mark);
      expect(r.rows.filter((x) => x.includes("success") && x.includes(rec.id))).toEqual([]);
      return r.out;
    };
    if (a.other !== "self") {
      const role = await person(A, a.wrongRole, b1);
      const said = await refuse(role, A);
      expect(await shown(role, beside)).not.toBe(await shown(right, beside));
      expect(said === "404" || /belum|tidak|hanya/i.test(said)).toBe(true);
    }
    if (a.other) await refuse(a.other === "self" ? await person(A, a.right, b1, "lain") : await person(A, a.other, b2), A);
    await refuse(await person(B, a.right, c1), B);
  }, 60_000);
});
