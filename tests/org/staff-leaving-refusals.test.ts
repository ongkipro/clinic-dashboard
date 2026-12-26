// Someone leaves (P28, ACCESS-26, migration 0241): who may use the eight functions, and what a second press does. The refusals behind their rows in
// the allow-list of tests/rls/rls.test.ts: wrong role, wrong branch, another clinic. Synthetic data (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { book } from "../../src/modules/scheduling/booking/booking";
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
  for (const week of [...new Set([0, 1, 2, 7, 8].map((d) => monday(localDay(d))))]) {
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
// One call of a function as this person: its answer, or the code it refused with.
const ask = (p: P, sql: string, ...args: unknown[]) => as(p, async (db) => (await db.query(`select ${sql} as r`, args)).rows[0].r)
  .catch((e: { code?: string; message: string }) => /^(ERR_[A-Z_]+(?:: [a-z_]+$)?)/.exec(e.message)?.[1] ?? `raw:${e.code ?? e.message}`);

let A: T; let B: T;
let OWN: P; let AP: P; let FH: P; let MGR: P; let MGR2: P; let FO: P; let FO2: P; let CS: P; let NUR: P; let FIN: P; let AUD: P; let DOC: P; let DOC2: P; let BOWN: P; let BMGR: P; let BFO: P;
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
  BOWN = await person(B, "owner"); BMGR = await person(B, "manager", B.b1); BFO = await person(B, "fo_cashier", B.b1);
  svc = await service({ own: OWN, fh: FH }, "SL-KONS", {});
  await setupBranch(A, OWN, [DOC.staffId, DOC2.staffId], [svc.itemId]);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const until = async (p: P) => (await h.admin.query(`select m.effective_to t from memberships m join staff s on s.membership_id = m.id where s.id = $1`, [p.staffId])).rows[0].t as Date | null;
const audits = async (code: string, id: string) => (await h.admin.query(`select count(*)::int n from audit_events where reason_code = $1 and object_id = $2`, [code, id])).rows[0].n as number;
const NO_ADMIN = () => [MGR, FH, FO, CS, NUR, FIN, AUD];

describe("the last working day (Owner, Admin Pusat)", () => {
  it("is refused to every other role, to another clinic and for oneself; nothing changes", async () => {
    const x = await person(A, "bc", A.b1);
    for (const p of NO_ADMIN()) for (const f of ["staff_end_membership_on($1, (now() at time zone 'Asia/Jakarta')::date + 7)", "staff_end_membership_withdraw($1)", "staff_leaving_counts($1, null, null)"]) expect(await ask(p, f, x.staffId), `${p.role} ${f}`).toBe("ERR_FORBIDDEN");
    for (const f of ["staff_end_membership_on($1, (now() at time zone 'Asia/Jakarta')::date + 7)", "staff_end_membership_withdraw($1)", "staff_leaving_counts($1, null, null)"]) expect(await ask(BOWN, f, x.staffId), f).toBe("ERR_NOT_FOUND");
    expect(await ask(OWN, "staff_end_membership_on($1, (now() at time zone 'Asia/Jakarta')::date + 7)", OWN.staffId)).toMatch(/^ERR_/);
    expect(await ask(AP, "staff_end_membership_on($1, (now() at time zone 'Asia/Jakarta')::date + 7)", OWN.staffId)).toBe("ERR_FORBIDDEN");
    expect(await until(x)).toBeNull();
  });
  it("a past day is refused; a second press gives the same day; taking it back works once", async () => {
    const x = await person(A, "bc", A.b1);
    expect(await ask(OWN, "staff_end_membership_on($1, (now() at time zone 'Asia/Jakarta')::date - 2)", x.staffId)).toBe("ERR_INVALID_INPUT: last_day");
    const twice = [await ask(OWN, "staff_end_membership_on($1, (now() at time zone 'Asia/Jakarta')::date + 7)", x.staffId), await ask(OWN, "staff_end_membership_on($1, (now() at time zone 'Asia/Jakarta')::date + 7)", x.staffId)] as Date[];
    expect(twice[1]).toEqual(twice[0]);
    expect(await until(x)).toEqual(twice[0]);
    // one notice for the branch, however often it is pressed
    expect((await h.admin.query(`select count(*)::int n from notifications where type = 'staff_left' and subject_id = $1 and branch_id = $2`, [x.staffId, A.b1])).rows[0].n).toBe(1);
    expect(await ask(OWN, "staff_end_membership_withdraw($1)", x.staffId)).toBe("");
    expect(await until(x)).toBeNull();
    expect(await ask(OWN, "staff_end_membership_withdraw($1)", x.staffId)).toMatch(/^ERR_VERSION_CONFLICT/);
    expect(await audits("membership_end_withdrawn", x.staffId)).toBe(1);
  });
});

describe("the work that is left (manager of the branch, Owner, Admin Pusat)", () => {
  it("is refused to every other role; a manager of another branch and another clinic do not find the person", async () => {
    const x = await person(A, "doctor", A.b1);
    await appointment(A, await patient(A, "Rahasia Tinggal"), quarter(50 * H), x);
    await ask(OWN, "staff_end_membership($1)", x.staffId);
    for (const p of [FH, FO, CS, NUR, FIN, AUD]) for (const f of ["staff_left_work($1, null)", "staff_left_release($1, null, 'chat')"]) expect(await ask(p, f, x.staffId), `${p.role} ${f}`).toBe("ERR_FORBIDDEN");
    for (const p of [MGR2, BMGR, BOWN]) for (const f of [`staff_left_work($1, '${A.b1}')`, `staff_left_release($1, '${A.b1}', 'chat')`, "staff_left_work($1, null)"]) expect(await ask(p, f, x.staffId), `${p.role} ${f}`).toBe("ERR_NOT_FOUND");
    for (const p of [MGR, OWN, AP]) expect(await ask(p, `staff_left_work($1, '${A.b1}')`, x.staffId), p.role).toMatchObject({ staff_id: x.staffId, counts: { appointment: 1 }, appointments: [{ patient_name: "Rahasia Tinggal" }] });
  });
  it("gives chats, leads or follow-ups back once; a second press finds nothing and changes nothing", async () => {
    const x = await person(A, "bc", A.b1);
    await h.admin.query(`insert into leads (tenant_id, branch_id, source, stage, created_by, created_as, command_key, assignee_staff_id, assigned_at)
      values ($1, $2, 'whatsapp', 'new', $3, 'central_cs', $4, $5, now())`, [A.tenantId, A.b1, CS.staffId, crypto.randomUUID(), x.staffId]);
    await ask(OWN, "staff_end_membership($1)", x.staffId);
    expect(await ask(MGR, "staff_left_release($1, null, 'patient')", x.staffId)).toBe("ERR_INVALID_INPUT: kind");
    expect(await ask(MGR, "staff_left_release($1, null, 'lead')", x.staffId)).toBe(1);
    expect(await ask(MGR, "staff_left_release($1, null, 'lead')", x.staffId)).toBe("ERR_VERSION_CONFLICT: nothing_left");
    expect(await audits("staff_work_released", x.staffId)).toBe(1);
  });
});

describe("another performer for a booked appointment (the booking writers)", () => {
  it("the readers name nobody of another branch or clinic, and refuse the wrong role", async () => {
    const x = await person(A, "doctor", A.b1);
    const id = await appointment(A, await patient(A), quarter(52 * H), x);
    await ask(OWN, "staff_end_membership($1)", x.staffId);
    const days = `'${localDay(0)}', '${localDay(5)}'`;
    for (const p of [OWN, AP, MGR, FO, CS, NUR]) expect(await ask(p, `appointments_unstaffed($1, ${days})`, A.b1), p.role).toContain(id);
    for (const p of [FIN, AUD, FH]) expect(await ask(p, `appointments_unstaffed($1, ${days})`, A.b1), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [FO2, MGR2, BFO, BOWN]) expect(await ask(p, `appointments_unstaffed($1, ${days})`, A.b1), p.role).toBe("ERR_NOT_FOUND");
    for (const p of [NUR, FIN, AUD, FH]) for (const f of ["appointment_staff_options($1)", `appointment_replace_staff($1, '${DOC.staffId}')`]) expect(await ask(p, f, id), `${p.role} ${f}`).toBe("ERR_FORBIDDEN");
    for (const p of [FO2, MGR2, BFO, BOWN]) for (const f of ["appointment_staff_options($1)", `appointment_replace_staff($1, '${DOC.staffId}')`]) expect(await ask(p, f, id), `${p.role} ${f}`).toBe("ERR_NOT_FOUND");
    expect((await h.admin.query(`select performer_staff_id p from appointments where id = $1`, [id])).rows[0].p).toBe(x.staffId);
  });
  it("refuses while the first one still works there, offers only who can and is free, and takes nobody of another clinic", async () => {
    const x = await person(A, "doctor", A.b1);
    const id = await appointment(A, await patient(A), quarter(54 * H), x);
    const row = async () => (await h.admin.query(`select patient_id, starts_at, ends_at, state, performer_staff_id from appointments where id = $1`, [id])).rows[0];
    const before = await row();
    expect(await ask(FO, "appointment_replace_staff($1, $2)", id, DOC.staffId)).toBe("ERR_VERSION_CONFLICT: still_works_here");
    await ask(OWN, "staff_end_membership($1)", x.staffId);
    expect((await ask(FO, "appointment_staff_options($1)", id) as { id: string }[]).map((s) => s.id).sort()).toEqual([DOC.staffId, DOC2.staffId].sort());
    expect(await ask(FO, "appointment_replace_staff($1, $2)", id, BFO.staffId)).toBe("ERR_VERSION_CONFLICT: slot_taken"); // someone of another clinic is never free here
    expect(await row()).toEqual(before);
    expect((await h.admin.query(`select count(*)::int n from resource_reservations where appointment_id = $1 and active`, [id])).rows[0].n).toBe(2); // performer and room stay held
  });
  const held = async (id: string) => (await h.admin.query(`select kind, resource_id r, active from resource_reservations where appointment_id = $1 order by kind desc, active, id`, [id])).rows as { kind: string; r: string; active: boolean }[];
  it("replaces once at a double press, and keeps patient, time, state and room", async () => {
    const x = await person(A, "doctor", A.b1);
    const id = await appointment(A, await patient(A), quarter(56 * H), x);
    const row = async () => (await h.admin.query(`select patient_id, starts_at, ends_at, state, performer_staff_id from appointments where id = $1`, [id])).rows[0];
    const before = await row();
    const room = (await held(id)).find((r) => r.kind === "room")!;
    await ask(OWN, "staff_end_membership($1)", x.staffId);
    const both = await Promise.all([ask(FO, "appointment_replace_staff($1, $2)", id, DOC.staffId), ask(FO, "appointment_replace_staff($1, $2)", id, DOC.staffId)]);
    expect(both.map((r) => (typeof r === "string" ? r : "ok")).sort()).toEqual(["ERR_VERSION_CONFLICT: still_works_here", "ok"]);
    expect(await row()).toEqual({ ...before, performer_staff_id: DOC.staffId });
    // only the performer is exchanged: the first one's row is released, never changed, and the room is the same row
    expect(await held(id)).toEqual([{ kind: "staff", r: x.staffId, active: false }, { kind: "staff", r: DOC.staffId, active: true }, room]);
    expect(await ask(FO, "appointment_detail($1)", id)).toMatchObject({ performer_id: DOC.staffId, rooms: [{ id: room.r }] });
    expect(await audits("appointment_staff_replaced", id)).toBe(1);
  });
  it("two people who choose different colleagues at once: one is taken, the other is told", async () => {
    const x = await person(A, "doctor", A.b1);
    const id = await appointment(A, await patient(A), quarter(58 * H), x);
    await ask(OWN, "staff_end_membership($1)", x.staffId);
    const both = await Promise.all([ask(FO, "appointment_replace_staff($1, $2)", id, DOC.staffId), ask(CS, "appointment_replace_staff($1, $2)", id, DOC2.staffId)]);
    expect(both.map((r) => (typeof r === "string" ? r : "ok")).sort()).toEqual(["ERR_VERSION_CONFLICT: still_works_here", "ok"]);
    expect((await held(id)).filter((r) => r.kind === "staff" && r.active)).toHaveLength(1);
  });
  it("refuses a colleague who treats someone else at that time; nothing changes", async () => {
    const x = await person(A, "doctor", A.b1);
    const at = quarter(60 * H);
    const id = await appointment(A, await patient(A), at, x);
    await as(OWN, (db) => upsertRoom(db, A.b1, { name: "Konsul dua", kind: "consultation" }));
    const pt = await patient(A);
    await as(FO, (db) => book(db, crypto.randomUUID(), { branchId: A.b1, versionId: svc.versionId, patientId: pt, startsAt: at, staffId: DOC.staffId, channel: "phone" }));
    await ask(OWN, "staff_end_membership($1)", x.staffId);
    const before = await held(id);
    expect((await ask(FO, "appointment_staff_options($1)", id) as { id: string }[]).map((s) => s.id)).toEqual([DOC2.staffId]);
    expect(await ask(FO, "appointment_replace_staff($1, $2)", id, DOC.staffId)).toBe("ERR_VERSION_CONFLICT: slot_taken");
    expect(await held(id)).toEqual(before);
  });
  it("an earlier performer who came back can take the appointment again", async () => {
    const x = await person(A, "doctor", A.b1); const y = await person(A, "doctor", A.b1);
    const start = quarter(62 * H);
    await roster(A.b1, OWN, [x.staffId, y.staffId]);
    const id = await appointment(A, await patient(A), start, x);
    await ask(OWN, "staff_end_membership_on($1, $2)", x.staffId, localDay(1));
    expect(await ask(MGR, "appointment_replace_staff($1, $2)", id, y.staffId)).toMatchObject({ staff_id: y.staffId });
    await ask(OWN, "staff_end_membership_withdraw($1)", x.staffId);
    await ask(OWN, "staff_end_membership($1)", y.staffId);
    expect(await ask(MGR, "appointment_replace_staff($1, $2)", id, x.staffId)).toMatchObject({ staff_id: x.staffId });
    expect((await held(id)).filter((r) => r.kind === "staff")).toEqual([{ kind: "staff", r: x.staffId, active: false }, { kind: "staff", r: y.staffId, active: false }, { kind: "staff", r: x.staffId, active: true }]);
  });
  it("works for an appointment booked before the service got a new version, with the colleagues the list offers", async () => {
    const x = await person(A, "doctor", A.b1);
    const old = await service({ own: OWN, fh: FH }, "SL-LAMA", {});
    await h.admin.query(`insert into branch_services (tenant_id, branch_id, item_id) values ($1, $2, $3)`, [A.tenantId, A.b1, old.itemId]);
    const id = await appointment(A, await patient(A), quarter(64 * H), x, old.versionId);
    const next = await as(OWN, (db) => publish(db, { itemId: old.itemId }, { name: "Layanan SL-LAMA", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 650_000 } as never, "Harga baru"));
    if (next.approvalId) await as(FH, (db) => decideApproval(db, next.approvalId!, true));
    expect((await h.admin.query(`select state from catalog_versions where id = $1`, [old.versionId])).rows[0].state).not.toBe("active");
    await ask(OWN, "staff_end_membership($1)", x.staffId);
    expect((await ask(FO, "appointment_staff_options($1)", id) as { id: string }[]).map((s) => s.id)).toContain(DOC2.staffId);
    expect(await ask(FO, "appointment_replace_staff($1, $2)", id, DOC2.staffId)).toMatchObject({ staff_id: DOC2.staffId });
    expect((await h.admin.query(`select catalog_version_id v from appointments where id = $1`, [id])).rows[0].v).toBe(old.versionId);
  });
});

describe("repairs after the outside review (r-access)", () => {
  const giveRole = async (p: P, role: Role, branch?: string) => {
    const rid = await assignRole(h.admin, { tenantId: p.tenantId, staffId: p.staffId, role });
    if (branch) await assignBranch(h.admin, { tenantId: p.tenantId, staffRoleId: rid, branchId: branch });
  };
  it("an appointment is left over when the performer keeps a clinical role the service does not take", async () => {
    const x = await person(A, "doctor", A.b1);
    await giveRole(x, "nurse", A.b1);
    const id = await appointment(A, await patient(A), quarter(66 * H), x); // the service is performed by a doctor
    const days = `'${localDay(0)}', '${localDay(5)}'`;
    expect(await ask(FO, `appointments_unstaffed($1, ${days})`, A.b1)).not.toContain(id);
    expect(await ask(OWN, "staff_role_remove($1, 'doctor')", x.staffId)).toBe("");
    expect(await ask(FO, `appointments_unstaffed($1, ${days})`, A.b1)).toContain(id);
    expect(await ask(MGR, "staff_left_work($1, null)", x.staffId)).toMatchObject({ counts: { appointment: 1 } });
    expect(await ask(FO, "appointment_replace_staff($1, $2)", id, DOC.staffId)).toMatchObject({ staff_id: DOC.staffId });
  });
  it("Owner and Admin Pusat are not given to somebody with a planned last day; other roles are", async () => {
    const x = await person(A, "bc", A.b1);
    await ask(OWN, "staff_end_membership_on($1, $2)", x.staffId, localDay(7));
    for (const r of ["owner", "admin_pusat"]) expect(await ask(OWN, `role_assign($1, '${r}')`, x.staffId), r).toBe("ERR_VERSION_CONFLICT: leave_planned");
    expect(await ask(OWN, "role_assign($1, 'marketing')", x.staffId)).toMatchObject({ state: "active" });
    await ask(OWN, "staff_end_membership_withdraw($1)", x.staffId);
    expect(await ask(OWN, "role_assign($1, 'admin_pusat')", x.staffId)).toMatchObject({ state: "active" });
  });
  it("the same day again writes nothing; a withdrawn day takes its notice back, a new one is told again", async () => {
    const x = await person(A, "bc", A.b1);
    const told = async () => (await h.admin.query(`select settled_at is not null as done from notifications where type = 'staff_left' and subject_id = $1 order by created_at, id`, [x.staffId])).rows.map((r) => r.done);
    for (const d of [7, 7]) await ask(OWN, "staff_end_membership_on($1, $2)", x.staffId, localDay(d));
    expect([await audits("membership_end_planned", x.staffId), await told()]).toEqual([1, [false]]);
    await ask(OWN, "staff_end_membership_on($1, $2)", x.staffId, localDay(9));
    expect([await audits("membership_end_planned", x.staffId), await told()]).toEqual([2, [false]]);
    await ask(OWN, "staff_end_membership_withdraw($1)", x.staffId);
    expect(await told()).toEqual([true]);
    await ask(OWN, "staff_end_membership_on($1, $2)", x.staffId, localDay(8));
    expect(await told()).toEqual([true, false]);
  });
  it("work left at one branch does not keep the notice of another branch open", async () => {
    const x = await person(A, "bc", A.b2);
    await h.admin.query(`insert into leads (tenant_id, branch_id, source, stage, created_by, created_as, command_key, assignee_staff_id, assigned_at)
      values ($1, $2, 'whatsapp', 'new', $3, 'central_cs', $4, $5, now())`, [A.tenantId, A.b1, CS.staffId, crypto.randomUUID(), x.staffId]);
    const open = async () => (await h.admin.query(`select branch_id b from notifications where type = 'staff_left' and subject_id = $1 and settled_at is null`, [x.staffId])).rows.map((r) => r.b).sort();
    await ask(OWN, "staff_end_membership_on($1, $2)", x.staffId, localDay(7));
    expect(await open()).toEqual([A.b1, A.b2].sort());
    await ask(OWN, "staff_end_membership_withdraw($1)", x.staffId);
    expect(await open()).toEqual([A.b1]);
  });
});
