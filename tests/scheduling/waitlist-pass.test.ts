// FF-7 (PR-81, UX-5; 0540): a freed place goes on to the next who waits when it is declined or not answered; Ambil Slot Ini books it.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { book } from "../../src/modules/scheduling/booking/booking";
import { setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters";
import { cancelAppointment } from "../../src/modules/scheduling/appointments/appointments";
import { runWaitlistScan } from "../../src/modules/scheduling/waitlist/scan";
import { addToWaitlist, recordOfferOutcome, setWishes, takeOffer, waitlistList, type Wishes } from "../../src/modules/scheduling/waitlist/waitlist";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Tunggu Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`tunggu${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Tunggu ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  for (const b of branches) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: branches[0] };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, branch?: string) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: branch ?? p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? [e.code, (e as { reason?: string }).reason].filter(Boolean).join(":") : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const TZ = "Asia/Jakarta";
const day = (k: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(Date.now() + k * 86_400_000));
const plus = (d: string, k: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };
const monday = (d: string) => plus(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
async function patient(t: T, name = "Pasien Tunggu"): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`, [t.tenantId, t.b1, name])).rows[0].id as string;
}

let A: T; let B: T;
let OWN: P; let FH: P; let FO: P; let FO2: P; let CS: P; let FIN: P; let NUR: P; let NUR2: P; let BFO: P;
let facial: string; let item: string;
async function service(sku: string, f: Record<string, unknown>) {
  const v = await as(OWN, (db) => publish(db, { kind: "service", code: sku }, {
    name: `Layanan ${sku}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", booking_dp_enabled: true, booking_dp_amount: 200_000,
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter",
    aftercare_text: "Perawatan", eligibility: [{ role: "nurse", mode: "performs" }], resources: [{ kind: "room", code: "treatment" }], ...f,
  } as never, "Layanan baru"));
  if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
  return { itemId: v.itemId, versionId: v.versionId };
}
const count = async (sql: string, ...p: unknown[]) => Number((await h.admin.query(`select count(*) as n from ${sql}`, p)).rows[0].n);

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); FO = await person(A, "fo_cashier", A.b1); FO2 = await person(A, "fo_cashier", A.b2);
  CS = await person(A, "central_cs"); FIN = await person(A, "finance"); NUR = await person(A, "nurse", A.b1); NUR2 = await person(A, "nurse", A.b2);
  BFO = await person(B, "fo_cashier", B.b1);
  const all = [0, 1, 2, 3, 4, 5, 6];
  const f = await service("FACIAL", {});
  facial = f.versionId; item = f.itemId;
  const t0 = monday(day(0));
  for (const [b, who] of [[A.b1, NUR], [A.b2, NUR2]] as const) {
    await as(OWN, (db) => setHours(db, b, all.map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }))));
    await as(OWN, (db) => upsertRoom(db, b, { name: "Ruang B", kind: "treatment" }));
    await as(OWN, (db) => setServices(db, b, [f.itemId]));
    for (const w of [t0, plus(t0, 7)]) await as(OWN, (db) => setWeek(db, b, w, [who.staffId], all.map((i) => plus(w, i)).filter((d) => d >= day(0)).map((d): ShiftRow => ({ staffId: who.staffId, date: d, starts: "00:00", ends: "24:00", kind: "work" }))));
  }
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const at = (d: string, hm: string) => new Date(`${d}T${hm}:00+07:00`);
const D = day(3), NOON = at(day(1), "12:00"); // the scan is asked at noon of tomorrow, when every offer of this test is older than half an hour
const wait = async (name: string, wishes?: Wishes) => {
  const pt = await patient(A, name);
  return { pt, id: (await as(CS, (db) => addToWaitlist(db, key(), { branchId: A.b1, patientId: pt, itemId: item, wishes }))).entryId };
};
const entry = async (id: string) => (await h.admin.query(`select state, offered_appointment_id as offered, booked_appointment_id as booked from waitlist_entries where id = $1`, [id])).rows[0];
const history = async (ap: string) => (await h.admin.query(`select entry_id, outcome from waitlist_offers where appointment_id = $1 order by offered_at, id`, [ap])).rows.map((r) => [r.entry_id, r.outcome]);
/** Somebody's appointment that is cancelled again: the place that comes free. */
async function freed(hm: string, d = D) {
  const pt = await patient(A, "Pasien Batal");
  const b = await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId: facial, startsAt: at(d, hm), staffId: NUR.staffId, channel: "staff" }));
  const id = b.appointmentId;
  await as(FO, (db) => cancelAppointment(db, key(), id, "Pasien berhalangan"));
  return id;
}
const clear = () => h.admin.query(`update waitlist_entries set state = 'removed', offered_appointment_id = null, offered_at = null, closed_at = now(), close_reason = 'removed' where state in ('waiting','offered')`);

describe("a freed place is passed on", () => {
  it("the first declines, the second lets it lapse, the third takes it with one press; a double press books once", async () => {
    const [a, b, c] = [await wait("Pasien Satu"), await wait("Pasien Dua"), await wait("Pasien Tiga")];
    const slot = await freed("10:00");
    expect([await entry(a.id), await entry(b.id)]).toMatchObject([{ state: "offered", offered: slot }, { state: "waiting" }]);
    const k = key();
    for (let i = 0; i < 2; i++) expect(await as(FO, (db) => recordOfferOutcome(db, k, a.id, slot, null))).toBe("waiting"); // the second press changes nothing
    expect([await entry(a.id), await entry(b.id)]).toMatchObject([{ state: "waiting" }, { state: "offered", offered: slot }]);
    expect(await runWaitlistScan(app, new Date(Date.now() + 20 * 60_000))).toBe(0); // twenty minutes are not half an hour
    expect(await runWaitlistScan(app, NOON)).toBe(1);
    expect([await entry(b.id), await entry(c.id)]).toMatchObject([{ state: "waiting" }, { state: "offered", offered: slot }]);
    expect(await runWaitlistScan(app, NOON)).toBe(0); // nobody else could take it: it stays with the third
    const row = (await as(FO, (db) => waitlistList(db, A.b1))).find((r) => r.id === c.id)!;
    expect(row).toMatchObject({ offered_staff: expect.stringContaining("Staf"), state: "offered" });
    const t = key();
    const one = await as(CS, (db) => takeOffer(db, t, c.id, slot));
    const two = await as(CS, (db) => takeOffer(db, t, c.id, slot));
    expect(two.appointment_id).toBe(one.appointment_id);
    expect(await count("appointments where patient_id = $1", c.pt)).toBe(1);
    expect((await h.admin.query(`select starts_at, performer_staff_id as who, state from appointments where id = $1`, [one.appointment_id])).rows[0]).toMatchObject({ starts_at: at(D, "10:00"), who: NUR.staffId, state: "booked" });
    expect(await entry(c.id)).toMatchObject({ state: "booked", booked: one.appointment_id });
    expect(await history(slot)).toEqual([[a.id, "declined"], [b.id, "lapsed"], [c.id, "booked"]]);
    expect(await why(as(FO, (db) => takeOffer(db, key(), c.id, slot)))).toMatch(/^ERR_VERSION_CONFLICT/);
    await clear();
  });
  it("a place that was taken meanwhile is refused, leaves nothing and is offered to nobody", async () => {
    const [a, b] = [await wait("Pasien Empat"), await wait("Pasien Lima")];
    const slot = await freed("11:00");
    const other = await patient(A, "Pasien Cepat");
    await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: other, versionId: facial, startsAt: at(D, "11:00"), staffId: NUR.staffId, channel: "staff" }));
    expect(await why(as(FO, (db) => takeOffer(db, key(), a.id, slot)))).toMatch(/^ERR_/);
    expect(await count("appointments where patient_id = $1", a.pt)).toBe(0);
    await as(FO, (db) => waitlistList(db, A.b1)); // opening the list clears it up
    expect([await entry(a.id), await entry(b.id)]).toMatchObject([{ state: "waiting" }, { state: "waiting" }]);
    expect(await history(slot)).toEqual([[a.id, "taken"]]);
    await clear();
  });
  it("wishes decide who is asked: day, part of the day, person; they can be changed", async () => {
    const dow = new Date(`${D}T12:00:00Z`).getUTCDay(), none = { days: [], parts: [], staffId: null };
    const w1 = await wait("Pasien Hari Lain", { ...none, days: [(dow + 1) % 7] });
    const w2 = await wait("Pasien Sore", { ...none, parts: ["sore"] });
    const w3 = await wait("Pasien Cocok", { days: [dow], parts: ["pagi", "siang"], staffId: NUR.staffId });
    expect(await why(as(FO, (db) => setWishes(db, key(), w1.id, { ...none, staffId: NUR2.staffId })))).toBe("ERR_NOT_FOUND:person not found"); // another branch's nurse
    const slot = await freed("13:00");
    expect([await entry(w1.id), await entry(w2.id), await entry(w3.id)]).toMatchObject([{ state: "waiting" }, { state: "waiting" }, { state: "offered", offered: slot }]);
    await as(FO, (db) => setWishes(db, key(), w1.id, { ...none, days: [0, 1, 2, 3, 4, 5, 6] })); // every day is no wish
    expect((await as(FO, (db) => waitlistList(db, A.b1))).find((r) => r.id === w1.id)).toMatchObject({ wish_days: null, wish_parts: null });
    await as(FO, (db) => recordOfferOutcome(db, key(), w3.id, slot, null));
    expect(await entry(w1.id)).toMatchObject({ state: "offered", offered: slot });
    await clear();
  });
  it("another branch, another clinic and a role that does not book are refused; the scan runs on the worker only", async () => {
    const a = await wait("Pasien Enam"), slot = await freed("15:00");
    for (const p of [BFO, FO2, FIN]) {
      expect(await why(as(p, (db) => takeOffer(db, key(), a.id, slot)))).toMatch(/^ERR_(NOT_FOUND|FORBIDDEN)/);
      expect(await why(as(p, (db) => setWishes(db, key(), a.id, { days: [1], parts: [], staffId: null })))).toMatch(/^ERR_(NOT_FOUND|FORBIDDEN)/);
    }
    expect(await why(as(FO, (db) => takeOffer(db, key(), a.id, crypto.randomUUID())))).toBe("ERR_VERSION_CONFLICT:offer_changed"); // an older page names another place
    expect(await why(as(FO, (db) => db.query(`select waitlist_scan_tenant($1)`, [A.tenantId])))).toBe("raw:42501");
    expect(await entry(a.id)).toMatchObject({ state: "offered", offered: slot });
    await expect(h.admin.query(`delete from waitlist_offers where entry_id = $1`, [a.id])).rejects.toThrow();
  });
});
