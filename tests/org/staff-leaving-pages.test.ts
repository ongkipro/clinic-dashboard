// Someone leaves (P28, ACCESS-26): the page and the actions over migration 0241, as Owner, Admin Pusat and the manager of the branch use them, and
// what another clinic gets. The refusals of the database functions themselves: staff-leaving-refusals.test.ts. Synthetic data (MIG-2).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/staf", redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

import { leavingLines } from "../../src/app/(app)/staf/left-labels";
import { EndMembership } from "../../src/app/(app)/staf/leaving-forms";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { activeContext, renderedContext } from "../../src/modules/org/context/context";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { endMembershipAction, endMembershipOnAction, releaseLeftAction, removeRoleAction, replaceStaffAction, withdrawEndAction } from "../../src/modules/org/staff/actions";
import { loadAppointments } from "../../src/app/(app)/jadwal/daftar/data";
import { State } from "../../src/app/(app)/jadwal/daftar/view";
import { loadJadwal } from "../../src/app/(app)/jadwal/data";
import LatePage from "../../src/app/(app)/jadwal/[id]/terlambat/page";
import JanjiPage from "../../src/app/(app)/jadwal/[id]/page";
import { loadJanji } from "../../src/app/(app)/jadwal/janji";
import { loadTerdampak } from "../../src/app/(app)/jadwal/terdampak/data";
import { ReplacePanel } from "../../src/app/(app)/jadwal/replace-panel";
import PekerjaanPage from "../../src/app/(app)/staf/[id]/pekerjaan/page";
import { loadLeftWork, loadStaffDetail } from "../../src/modules/org/staff/page-data";
import { setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(name = "PT Janji Sintetis", tz = "Asia/Jakarta"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, $3) returning id`, [tenantId, c, tz])).rows[0].id as string;
  return { tenantId, b1: await br("DP1"), b2: await br("DP2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`jp${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Janji ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const bs = TENANT_WIDE.includes(role) ? [] : branches.length ? branches : [t.b1];
  for (const b of bs) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: bs[0] };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const localDay = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + days * 86_400_000));
const monday = (d: string) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
};

async function patient(t: T, name = "Pasien DP"): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`,
    [t.tenantId, name, t.b1],
  )).rows[0].id as string;
}

async function service(t: { own: P; fh: P }, code: string, f: Record<string, unknown>) {
  const v = await as(t.own, (db) => publish(db, { kind: "service", code }, {
    name: `Layanan ${code}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation",
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter",
    aftercare_text: "Perawatan setelah tindakan", eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "consultation" }], ...f,
  } as never, "Layanan baru"));
  if (v.approvalId) await as(t.fh, (db) => decideApproval(db, v.approvalId!, true));
  return { itemId: v.itemId, versionId: v.versionId };
}
async function setupBranch(t: T, own: P, doctors: string[], services: string[], branch = t.b1) {
  await as(own, (db) => setHours(db, branch, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "23:45" }))));
  await as(own, (db) => upsertRoom(db, branch, { name: `Konsul ${branch.slice(0, 4)}`, kind: "consultation" }));
  await as(own, (db) => setServices(db, branch, services));
  await roster(branch, own, doctors);
}
async function roster(branch: string, own: P, doctors: string[]) {
  for (const week of [...new Set([0, 1, 2, 7, 8, 9].map((d) => monday(localDay(d))))]) {
    // Only today and later can be rostered (roster_set_week refuses a past shift).
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => { const x = new Date(`${week}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + i); return x.toISOString().slice(0, 10); })
      .filter((d) => d >= localDay(0));
    if (!days.length) continue;
    await as(own, (db) => setWeek(db, branch, week, doctors, days.flatMap((d) => doctors.map((s) => ({ staffId: s, date: d, starts: "00:00", ends: "23:45", kind: "work" as const })))));
  }
}
// A booked appointment starting at `start` (the admin connection; resources reserved so reschedule and release work).
async function appointment(t: T, pt: string, start: Date, doc: P, versionId = svc.versionId, state = "booked", branch = t.b1) {
  const e = new Date(start.getTime() + 30 * 60_000);
  const room = (await h.admin.query(`select id from rooms where tenant_id = $1 and branch_id = $2 order by created_at, id limit 1`, [t.tenantId, branch])).rows[0].id as string;
  await h.admin.query(`alter table appointments disable trigger appointments_guard`);
  await h.admin.query(`alter table resource_reservations disable trigger resource_reservations_guard`);
  try {
    const id = (await h.admin.query(
      `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, hold_until, channel, created_by, created_as, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, case when $8 = 'held' then $6::timestamptz - interval '1 day' end, 'phone', $5, 'fo_cashier', now() - interval '4 days') returning id`,
      [t.tenantId, branch, pt, versionId, doc.staffId, start, e, state])).rows[0].id as string;
    for (const [k, r] of [["staff", doc.staffId], ["room", room]])
      await h.admin.query(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) values ($1, $2, $3, $4, $5, $6, $7)`,
        [t.tenantId, branch, id, k, r, start, e]);
    return id;
  } finally {
    await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
    await h.admin.query(`alter table resource_reservations enable always trigger resource_reservations_guard`);
  }
}
// Never across midnight in Jakarta: the rostered shift ends at 23:45, so a late start moves three hours on.
const quarter = (ms: number) => {
  const x = Math.ceil((Date.now() + ms) / 900_000) * 900_000;
  return new Date((x + 7 * 3_600_000) % 86_400_000 >= 22.75 * 3_600_000 ? x + 3 * 3_600_000 : x);
};
const H = 3_600_000;

let A: T; let B: T;
let OWN: P; let AP: P; let FH: P; let MGR: P; let MGR2: P; let FO: P; let FO2: P; let CS: P; let NUR: P; let FIN: P; let AUD: P; let DOC: P; let DOC2: P; let BOWN: P; let BMGR: P;
let svc: { itemId: string; versionId: string };

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant("PT Janji Lain");
  OWN = await person(A, "owner"); AP = await person(A, "admin_pusat"); FH = await person(A, "facility_head", A.b1); MGR = await person(A, "manager", A.b1); MGR2 = await person(A, "manager", A.b2);
  FO = await person(A, "fo_cashier", A.b1); FO2 = await person(A, "fo_cashier", A.b2); CS = await person(A, "central_cs"); NUR = await person(A, "nurse", A.b1);
  FIN = await person(A, "finance"); AUD = await person(A, "auditor"); DOC = await person(A, "doctor", A.b1); DOC2 = await person(A, "doctor", A.b1);
  BOWN = await person(B, "owner"); BMGR = await person(B, "manager", B.b1); await person(B, "fo_cashier", B.b1);
  svc = await service({ own: OWN, fh: FH }, "SL-KONS", {});
  await setupBranch(A, OWN, [DOC.staffId, DOC2.staffId], [svc.itemId]);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

// The request of this person: what requestContext answers, and the fields every form carries.
async function signIn(p: P) {
  const active = await activeContext(app, p.acc, { tenantId: p.tenantId, role: p.role, branchId: p.branch ?? null });
  io.pool = app;
  io.rc = { kind: "ok", accountId: p.acc, sessionId: "s", selection: {}, active };
  return renderedContext(active!.context);
}
async function press(p: P, action: (s: object, f: FormData) => Promise<{ ok?: string; error?: string }>, fields: Record<string, string>, key = crypto.randomUUID()) {
  const c = await signIn(p);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b ?? "", key, ...fields })) f.set(k, v);
  return action({}, f);
}
const open = async (p: P, staffId: string, branch?: string) => { await signIn(p); return loadLeftWork(staffId, branch); };
const performer = async (id: string) => (await h.admin.query(`select performer_staff_id p, starts_at, state from appointments where id = $1`, [id])).rows[0] as { p: string; starts_at: Date; state: string };

describe("ending a membership", () => {
  it("the staff page counts what would be left, before anything is ended, and a day in the future keeps the access until it has passed", async () => {
    const x = await person(A, "doctor", A.b1);
    await appointment(A, await patient(A), quarter(50 * H), x);
    await signIn(AP);
    const before = await loadStaffDetail(x.staffId);
    expect(before).toMatchObject({ kind: "ok", behind: [], leaving: [{ branch: "DP1", kind: "appointment", count: 1 }] });
    expect((await press(AP, endMembershipOnAction, { staff: x.staffId, last_day: localDay(-3) })).error).toBe("Hari kerja terakhir mulai hari ini sampai satu tahun ke depan.");
    expect((await press(AP, endMembershipOnAction, { staff: x.staffId, last_day: "" })).error).toBe("Isi hari kerja terakhir.");
    expect((await press(AP, endMembershipOnAction, { staff: x.staffId, last_day: localDay(1) })).ok).toMatch(/^Hari kerja terakhir disimpan\./);
    await signIn(AP);
    const after = await loadStaffDetail(x.staffId);
    if (after.kind !== "ok") throw new Error(after.kind);
    expect(after.staff.active).toBe(true);
    expect(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(after.staff.to!.getTime() - 1))).toBe(localDay(1));
    expect((await press(AP, withdrawEndAction, { staff: x.staffId })).ok).toMatch(/^Rencana keluar dibatalkan\./);
    await signIn(AP);
    expect(await loadStaffDetail(x.staffId)).toMatchObject({ staff: { to: null } });
  });
  it("another clinic's Owner and a manager change nothing", async () => {
    const x = await person(A, "doctor", A.b1);
    expect((await press(BOWN, endMembershipOnAction, { staff: x.staffId, last_day: localDay(3) })).error).toBe("Data tidak ditemukan.");
    expect((await press(MGR, endMembershipOnAction, { staff: x.staffId, last_day: localDay(3) })).error).toBe("Anda tidak memiliki akses untuk mengubah data staf ini.");
    expect((await press(BOWN, withdrawEndAction, { staff: x.staffId })).error).toBe("Data tidak ditemukan.");
    expect((await h.admin.query(`select m.effective_to t from memberships m join staff s on s.membership_id = m.id where s.id = $1`, [x.staffId])).rows[0].t).toBeNull();
  });
  it("the lines name the branch and the work; the form shows no day for an Owner or Admin Pusat", () => {
    expect(leavingLines([{ branch: "Kemang", kind: "exam", count: 1 }, { branch: "Kemang", kind: "appointment", count: 6 }, { branch: null, kind: "chat", count: 2 }]))
      .toEqual(["Kemang: 6 janji temu mendatang, 1 pemeriksaan belum ditandatangani", "Tanpa cabang: 2 percakapan"]);
    const html = renderToStaticMarkup(createElement(EndMembership, { staffId: OWN.staffId, name: "Rina", left: [], planned: null, canPlan: false, today: localDay(0), ctx: { t: "t", r: "owner", b: "" } as never }));
    expect(html).toContain("Akhiri Keanggotaan");
  });
});

describe("Pekerjaan yang Ditinggalkan", () => {
  it("the manager hands an appointment over: the patient keeps time and state, and the row leaves the list", async () => {
    const x = await person(A, "doctor", A.b1);
    const id = await appointment(A, await patient(A, "Rahasia Serah"), quarter(70 * H), x);
    expect((await press(OWN, endMembershipAction, { staff: x.staffId })).ok).toMatch(/Buka Pekerjaan yang Ditinggalkan/);
    const page = await open(MGR, x.staffId);
    if (page.kind !== "ok") throw new Error(page.kind);
    expect(page.canOpenStaff).toBe(true); // still listed for the branch they worked at
    expect(page.work.appointments).toMatchObject([{ id, patient_name: "Rahasia Serah" }]);
    expect(page.options[id].map((o) => o.id).sort()).toEqual([DOC.staffId, DOC2.staffId].sort());
    const was = await performer(id);
    expect((await press(MGR, replaceStaffAction, { appointment: id, to: "" })).error).toBe("Pilih petugas pengganti.");
    const key = crypto.randomUUID();
    const twice = [await press(MGR, replaceStaffAction, { appointment: id, to: DOC.staffId }, key), await press(MGR, replaceStaffAction, { appointment: id, to: DOC.staffId }, key)];
    expect(twice.map((r) => r.ok)).toEqual(Array(2).fill("Petugas diganti. Jam dan DP pasien tetap."));
    expect(await performer(id)).toEqual({ ...was, p: DOC.staffId });
    expect(await open(MGR, x.staffId)).toMatchObject({ kind: "ok", work: { counts: {}, appointments: [] } });
    expect((await press(MGR, replaceStaffAction, { appointment: id, to: DOC2.staffId })).error).toMatch(/sudah punya petugas/);
  });
  it("leads go back to the shared list", async () => {
    const x = await person(A, "bc", A.b1);
    const lead = (await h.admin.query(`insert into leads (tenant_id, branch_id, source, stage, created_by, created_as, command_key, assignee_staff_id, assigned_at)
      values ($1, $2, 'whatsapp', 'new', $3, 'central_cs', $4, $5, now()) returning id`, [A.tenantId, A.b1, CS.staffId, crypto.randomUUID(), x.staffId])).rows[0].id as string;
    await press(OWN, endMembershipAction, { staff: x.staffId });
    const fields = { staff: x.staffId, branch: A.b1, kind: "lead" };
    expect((await press(BMGR, releaseLeftAction, fields)).error).toBe("Data tidak ditemukan.");
    expect((await press(MGR2, releaseLeftAction, fields)).error).toBe("Data tidak ditemukan.");
    expect((await press(MGR, releaseLeftAction, fields)).ok).toMatch(/^Dikembalikan/);
    expect((await h.admin.query(`select assignee_staff_id a from leads where id = $1`, [lead])).rows[0].a).toBeNull();
    expect((await press(MGR, releaseLeftAction, fields)).error).toBe("Sudah dikembalikan. Muat ulang halaman.");
  });
  it("other roles are refused; another branch's manager and another clinic do not find the person or the appointment", async () => {
    const x = await person(A, "doctor", A.b1);
    const id = await appointment(A, await patient(A, "Rahasia Lain"), quarter(74 * H), x);
    await press(OWN, endMembershipAction, { staff: x.staffId });
    for (const p of [FH, FO, CS, NUR, FIN, AUD]) expect(await open(p, x.staffId), p.role).toEqual({ kind: "forbidden" });
    for (const p of [MGR2, BMGR, BOWN]) expect(await open(p, x.staffId, A.b1), p.role).toEqual({ kind: "not-found" });
    for (const p of [MGR2, BMGR, BOWN]) expect((await press(p, replaceStaffAction, { appointment: id, to: DOC.staffId })).error, p.role).toBe("Data tidak ditemukan.");
    expect((await performer(id)).p).toBe(x.staffId);
    expect(await open(OWN, "bukan-id")).toEqual({ kind: "not-found" });
  });
});

describe("one role or one branch taken away, and the mark on the appointment", () => {
  const notices = async (staffId: string) => (await h.admin.query(`select branch_id b, recipient_role r from notifications where type = 'staff_left' and subject_id = $1`, [staffId])).rows;
  const both = async (role: Role) => person(A, role, A.b1, A.b2);

  it("the confirm step counts per role and per branch; one branch goes, the role stays, one notice reaches that branch, nothing is cancelled", async () => {
    const x = await both("doctor");
    const here = await appointment(A, await patient(A), quarter(98 * H), x);
    await signIn(OWN);
    const d = await loadStaffDetail(x.staffId);
    if (d.kind !== "ok") throw new Error(d.kind);
    expect(d.leaving).toEqual([{ branch: "DP1", kind: "appointment", count: 1 }]);
    expect(d.roleLeaving).toEqual([
      { role: "doctor", branchId: null, counts: [{ branch: "DP1", kind: "appointment", count: 1 }] },
      ...d.staff.roles[0].branchIds.map((b) => ({ role: "doctor", branchId: b, counts: b === A.b1 ? [{ branch: "DP1", kind: "appointment", count: 1 }] : [] })),
    ]);
    const key = crypto.randomUUID();
    const fields = { staff: x.staffId, role: "doctor", branch: A.b1 };
    for (const p of [MGR, BOWN]) expect((await press(p, removeRoleAction, fields)).error, p.role).toBeTruthy();
    expect((await performer(here)).p).toBe(x.staffId);
    const twice = [await press(OWN, removeRoleAction, fields, key), await press(OWN, removeRoleAction, fields, key)];
    for (const r of twice) expect(r.ok).toMatch(/^Cabang dicabut dari peran ini\. Masih ada 1 janji temu/);
    expect((await h.admin.query(`select branch_id b from staff_branches where staff_id = $1`, [x.staffId])).rows).toEqual([{ b: A.b2 }]);
    expect(await notices(x.staffId)).toEqual([{ b: A.b1, r: "manager" }]);
    expect((await h.admin.query(`select count(*)::int n from membership_revocations r join staff s on s.membership_id = r.membership_id where s.id = $1`, [x.staffId])).rows[0].n).toBe(1);
    expect((await performer(here)).state).toBe("booked");
  });

  it("ending the membership with work of several kinds gives one notice, and a second press with the same key replays", async () => {
    const x = await person(A, "doctor", A.b1);
    const bc = await assignRole(h.admin, { tenantId: A.tenantId, staffId: x.staffId, role: "bc" });
    await assignBranch(h.admin, { tenantId: A.tenantId, staffRoleId: bc, branchId: A.b1 });
    const id = await appointment(A, await patient(A), quarter(100 * H), x);
    await h.admin.query(`insert into leads (tenant_id, branch_id, source, stage, created_by, created_as, command_key, assignee_staff_id, assigned_at)
      values ($1, $2, 'whatsapp', 'new', $3, 'central_cs', $4, $5, now())`, [A.tenantId, A.b1, CS.staffId, crypto.randomUUID(), x.staffId]);
    const key = crypto.randomUUID();
    const twice = [await press(OWN, endMembershipAction, { staff: x.staffId }, key), await press(OWN, endMembershipAction, { staff: x.staffId }, key)];
    for (const r of twice) expect(r.ok).toMatch(/^Keanggotaan diakhiri\./);
    expect(await notices(x.staffId)).toEqual([{ b: A.b1, r: "manager" }]);
    expect((await open(MGR, x.staffId))).toMatchObject({ kind: "ok", work: { counts: { appointment: 1, lead: 1 } } });
    expect((await performer(id)).state).toBe("booked"); // nothing is cancelled
    // The reminder of that appointment: patient, clinic, branch and time; never who treats.
    const params = (await h.admin.query(`select outbound_params(jsonb_populate_record(null::outbound_messages, $1)) p`,
      [{ tenant_id: A.tenantId, branch_id: A.b1, purpose: "care_reminder", source_kind: "appointment", source_id: id, patient_id: (await h.admin.query(`select patient_id p from appointments where id = $1`, [id])).rows[0].p }])).rows[0].p as string[];
    const name = (await h.admin.query(`select display_name n from staff where id = $1`, [x.staffId])).rows[0].n as string;
    expect(params.join(" ")).toMatch(/DP1.* pukul /);
    expect(params.join(" ")).not.toContain(name);
  });

  it("the calendar, the list and the appointment say the performer has to be replaced; who may change it gets the colleagues; afterwards the mark is gone", async () => {
    const x = await person(A, "doctor", A.b1);
    const at = quarter(122 * H);
    const id = await appointment(A, await patient(A, "Rahasia Tanda"), at, x);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(at);
    const marks = async (p: P) => {
      await signIn(p);
      const cal = await loadJadwal({ tanggal: day });
      const list = await loadAppointments({ dari: day });
      const one = await loadJanji(id);
      if (cal.kind !== "ok" || list.kind !== "ok" || one.kind !== "ok") throw new Error([cal.kind, list.kind, one.kind].join());
      const row = (rows: { id: string; unstaffed?: boolean }[]) => rows.find((r) => r.id === id)?.unstaffed;
      return { cal: row(cal.cal.appointments), list: row(list.cal.appointments), one: one.a.unstaffed, options: one.replacements?.length ?? null };
    };
    expect(await marks(FO)).toEqual({ cal: false, list: false, one: false, options: null });
    await press(OWN, endMembershipAction, { staff: x.staffId });
    const found = await marks(FO);
    expect(found).toMatchObject({ cal: true, list: true, one: true });
    expect(found.options).toBeGreaterThan(0);
    expect(await marks(NUR)).toEqual({ cal: true, list: true, one: true, options: null }); // reads the calendar, changes nothing
    expect(renderToStaticMarkup(createElement(State, { a: { state: "booked", unstaffed: true } }))).toContain("Petugas perlu diganti");
    expect(renderToStaticMarkup(createElement(State, { a: { state: "booked" } }))).not.toContain("Petugas perlu diganti");
    expect((await press(FO, replaceStaffAction, { appointment: id, to: DOC.staffId })).ok).toBeTruthy();
    expect(await marks(FO)).toEqual({ cal: false, list: false, one: false, options: null });
  });
});

// The page's own server body: page() -> main -> ... -> Suspense -> Body.
type El = { type: unknown; props: { children?: unknown; params?: unknown } };
async function body(page: unknown): Promise<string> {
  const find = (x: unknown): El | null => {
    if (!x || typeof x !== "object") return null;
    if (Array.isArray(x)) { for (const c of x) { const f = find(c); if (f) return f; } return null; }
    const e = x as El;
    return typeof e.type === "function" && e.props?.params ? e : find(e.props?.children);
  };
  const e = find(page)!;
  return renderToStaticMarkup(await (e.type as (p: unknown) => Promise<React.ReactElement>)(e.props));
}
const lead = async (staffId: string) => (await h.admin.query(`insert into leads (tenant_id, branch_id, source, stage, created_by, created_as, command_key, assignee_staff_id, assigned_at)
  values ($1, $2, 'whatsapp', 'new', $3, 'central_cs', $4, $5, now()) returning id`, [A.tenantId, A.b1, CS.staffId, crypto.randomUUID(), staffId])).rows[0].id as string;
const also = async (p: P, role: Role) => assignBranch(h.admin, { tenantId: A.tenantId, staffRoleId: await assignRole(h.admin, { tenantId: A.tenantId, staffId: p.staffId, role }), branchId: A.b1 });
const detail = async (staffId: string) => { await signIn(OWN); const d = await loadStaffDetail(staffId); if (d.kind !== "ok") throw new Error(d.kind); return d; };

describe("repairs of the check (0321)", () => {
  it("a role taken away: the answer and the staff page name only what is left now, also when it is no appointment or another clinical role stays", async () => {
    const x = await person(A, "doctor", A.b1);
    await also(x, "bc");
    await appointment(A, await patient(A), quarter(146 * H), x);
    await lead(x.staffId);
    expect((await detail(x.staffId)).behind).toEqual([]);
    expect((await press(OWN, removeRoleAction, { staff: x.staffId, role: "bc" })).ok).toBe("Peran dicabut. Masih ada pekerjaan atas nama staf ini. Buka Pekerjaan yang Ditinggalkan di halaman staf ini untuk membaginya.");
    expect((await detail(x.staffId)).behind).toEqual([{ branch: "DP1", kind: "lead", count: 1 }]); // the appointment is still theirs

    const y = await person(A, "doctor", A.b1);
    await also(y, "nurse");
    await appointment(A, await patient(A), quarter(170 * H), y); // a service for a doctor
    expect((await press(OWN, removeRoleAction, { staff: y.staffId, role: "doctor" })).ok).toMatch(/^Peran dicabut\. Masih ada 1 janji temu mendatang/);
    expect((await detail(y.staffId)).behind).toEqual([{ branch: "DP1", kind: "appointment", count: 1 }]);
  });

  it("the manager's notice settles with the last piece of work, not before; a planned last day keeps it", async () => {
    const open = async (id: string) => (await h.admin.query(`select count(*)::int n from notifications where type = 'staff_left' and subject_id = $1 and acknowledged_at is null and settled_at is null`, [id])).rows[0].n as number;
    const x = await person(A, "doctor", A.b1);
    await also(x, "bc");
    const id = await appointment(A, await patient(A), quarter(194 * H), x);
    await lead(x.staffId);
    await press(OWN, endMembershipAction, { staff: x.staffId });
    expect(await open(x.staffId)).toBe(1);
    expect((await press(MGR, releaseLeftAction, { staff: x.staffId, branch: A.b1, kind: "lead" })).ok).toBeTruthy();
    expect(await open(x.staffId)).toBe(1); // the appointment is still there
    expect((await press(MGR, replaceStaffAction, { appointment: id, to: DOC.staffId })).ok).toBeTruthy();
    expect(await open(x.staffId)).toBe(0);

    const y = await person(A, "bc", A.b1);
    await lead(y.staffId);
    await press(OWN, endMembershipOnAction, { staff: y.staffId, last_day: localDay(5) });
    expect((await press(MGR, releaseLeftAction, { staff: y.staffId, branch: A.b1, kind: "lead" })).ok).toBeTruthy();
    expect(await open(y.staffId)).toBe(1);
    // the planned day has passed with nothing left: no row changes any more, so the daily look settles it
    const z = await person(A, "bc", A.b1);
    await press(OWN, endMembershipOnAction, { staff: z.staffId, last_day: localDay(5) });
    await lead(z.staffId);
    const look = () => h.admin.query(`select credential_alert_scan_tenant($1)`, [A.tenantId]);
    await look();
    expect([await open(y.staffId), await open(z.staffId)]).toEqual([1, 1]);
    for (const p of [y, z]) await h.admin.query(`update memberships set effective_to = clock_timestamp() where id = (select membership_id from staff where id = $1)`, [p.staffId]);
    await look();
    expect([await open(y.staffId), await open(z.staffId)]).toEqual([0, 1]); // z still has a lead
  });

  it("a booking that waits for its DP can go to a colleague and keeps its deadline (0325); Admin Pusat gets no link to a cash page they may not open", async () => {
    const x = await person(A, "doctor", A.b1);
    const id = await appointment(A, await patient(A, "Rahasia Tahan"), quarter(41 * H), x, svc.versionId, "held");
    await h.admin.query(`insert into cash_shifts (tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as) values ($1, $2, $3, 'fo_cashier', 'open', 0, false, $4, $3, 'fo_cashier')`, [A.tenantId, A.b1, x.staffId, crypto.randomUUID()]);
    await press(OWN, endMembershipAction, { staff: x.staffId });
    const page = async (p: P) => { await signIn(p); return body(PekerjaanPage({ params: Promise.resolve({ id: x.staffId }), searchParams: Promise.resolve({}) })); };
    const html = await page(MGR);
    expect(html).toContain("menunggu DP");
    expect(html).toContain("Pilih pengganti");
    expect(html).toContain("/kasir/tutup/");
    expect(await page(AP)).not.toContain("/kasir/tutup/");
    const row = async () => (await h.admin.query(`select performer_staff_id, state, hold_until from appointments where id = $1`, [id])).rows[0];
    const before = await row();
    expect((await press(MGR, replaceStaffAction, { appointment: id, to: DOC.staffId })).ok).toBeTruthy();
    expect(await row()).toEqual({ ...before, performer_staff_id: DOC.staffId });
  });

  it("nobody free: the panel says that the DP is not forfeited, whoever changes it (0325); the manager's change starts from the clinic", async () => {
    expect(renderToStaticMarkup(createElement(ReplacePanel, { ctx: { t: "t", r: "fo_cashier", b: "" } as never, id: crypto.randomUUID(), patient: "P", performer: "dr. X", options: [], held: false }))).toContain("DP pasien tidak hangus.");
    const x = await person(A, "doctor", A.b1);
    const id = await appointment(A, await patient(A), quarter(218 * H), x);
    await press(OWN, endMembershipAction, { staff: x.staffId });
    await signIn(MGR);
    const html = await body(JanjiPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ aksi: "ubah" }) }));
    expect(html).toContain("tidak lagi bertugas pada jadwal ini\"");
    expect(html).toContain("Alasan perubahan"); // only with Kendala klinik
  });

  it("late today with a held DP and a performer who left: the page offers another time or a cancellation, not a closing as her lateness (0390)", async () => {
    const x = await person(A, "doctor", A.b1);
    const pt = await patient(A);
    const id = await appointment(A, pt, new Date(Math.max(Date.now() - 60_000, Date.parse(`${localDay(0)}T00:00:00+07:00`))), x); // of today, also just after midnight
    // a held DP without its receipt: the page only reads that one is held
    await h.admin.query(`do $$ begin alter table booking_deposits disable trigger booking_deposits_guard; set local session_replication_role = replica;
      insert into booking_deposits (tenant_id, branch_id, patient_id, appointment_id, catalog_version_id, receipt_id, method, amount, tax_category, is_pkp_at_receipt, vat_base, vat_amount, cutoff_hours, command_key, received_by, received_as)
      values ('${A.tenantId}', '${A.b1}', '${pt}', '${id}', '${svc.versionId}', gen_random_uuid(), 'cash', 100000, 'exempt_medical', false, 100000, 0, 24, '${crypto.randomUUID()}', '${FO.staffId}', 'fo_cashier');
      alter table booking_deposits enable always trigger booking_deposits_guard; end $$`);
    const page = async () => { await signIn(FO); return body(LatePage({ params: Promise.resolve({ id }) })); };
    expect(await page()).not.toContain("jadi DP tidak hangus");
    await press(OWN, endMembershipAction, { staff: x.staffId });
    const html = await page();
    expect(html).toContain("jadi DP tidak hangus");
    expect(html).toContain(`/jadwal/${id}?aksi=batal`);
    expect(html).not.toContain("DP ke Saldo");
  });

  it("Janji Terdampak names somebody with an announced last day for the bookings after it, once, and nobody of another branch", async () => {
    const x = await person(A, "doctor", A.b1);
    await appointment(A, await patient(A), quarter(26 * H), x);
    const late = await appointment(A, await patient(A), quarter(242 * H), x);
    const named = async (p: P) => { await signIn(p); const r = await loadTerdampak({}); if (r.kind !== "ok") throw new Error(r.kind); return { down: r.down.filter((d) => d.id === x.staffId), options: r.options.performers.filter((o) => o.id === x.staffId) }; };
    expect((await named(FO)).down).toEqual([]);
    await press(OWN, endMembershipOnAction, { staff: x.staffId, last_day: localDay(3) });
    const at = (await performer(late)).starts_at;
    const found = await named(FO);
    expect(found.down).toMatchObject([{ kind: "staff", cause: "left", count: 1, firstAt: at }]);
    expect(found.options).toHaveLength(1);
    expect((await named(FO2)).down).toEqual([]);
  });
});
