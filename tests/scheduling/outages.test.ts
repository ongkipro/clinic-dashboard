// FF-2 (PR-48, PR-83, UX-33; 0495): somebody or something drops out. The places close at once for the desk and for online booking, the appointments stay
// and are worked off: a colleague for the ticked ones, other times for the rest, each with what the patient said. The DP is never lost by it.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { groups, offers } from "../../src/app/(app)/jadwal/terdampak/model";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { receiveDeposit } from "../../src/modules/cashier/deposits/deposits";
import { publish } from "../../src/modules/catalog/catalog";
import { setHours, setServices, upsertDevice, upsertRoom } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { changeSetting } from "../../src/modules/settings/settings";
import { outagesAt } from "../../src/app/(app)/ringkasan/cabang/today";
import { appointmentDetail, cancelAppointmentShown, missedCalls, noteUnanswered, rescheduleShown, resourcesDown } from "../../src/modules/scheduling/appointments/appointments";
import { scheduleBoard } from "../../src/modules/scheduling/board/board";
import { book, openings, slots } from "../../src/modules/scheduling/booking/booking";
import { affectedWork, changeOutage, endOutage, noteChange, outagesMine, outagesNow, startOutage, swapPlace, takeOver } from "../../src/modules/scheduling/outages/outages";
import { addLeave, setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Halangan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`halangan${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Halangan ${n}` });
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
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`);
const half = (i: number) => `${String(8 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`; // 08:00, 08:30, ...
async function patient(t: T, name = "Pasien Halangan"): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`, [t.tenantId, t.b1, name])).rows[0].id as string;
}

let A: T; let B: T;
let OWN: P; let FH: P; let MGR: P; let FO: P; let FO2: P; let CS: P; let FIN: P; let BC: P; let DOC: P; let DOC2: P; let DOC3: P; let BOWN: P;
let konsul: string; let laser: string; let r1: string; let r2: string; let dev: string;
let W: string; // the Monday of the week after next
const D = (k: number) => plus(W, k);
async function service(sku: string, f: Record<string, unknown>) {
  const v = await as(OWN, (db) => publish(db, { kind: "service", code: sku }, {
    name: `Layanan ${sku}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation", booking_dp_enabled: true, booking_dp_amount: 200_000,
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter",
    aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }], ...f,
  } as never, "Layanan baru"));
  if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
  return { itemId: v.itemId, versionId: v.versionId };
}
const make = async (d: string, time: string, doc: P, versionId = konsul, name?: string) => {
  const pt = await patient(A, name);
  return (await as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId, startsAt: at(d, time), staffId: doc.staffId, channel: "phone" }))).appointmentId;
};
const staffCause = (p: P) => ({ kind: "staff" as const, id: p.staffId });
const work = (p: P, d: string, to = d, by = FO) => as(by, (db) => affectedWork(db, A.b1, staffCause(p), d, to));
const start = (p: P, d: string, from: string | null, until: string | null, by = FO, k = key()) =>
  as(by, (db) => startOutage(db, k, { branchId: A.b1, kind: "staff", resourceId: p.staffId, from: from && `${d} ${from}`, until: until && `${d} ${until}`, note: null }));
const publicPick = async (d: string, time: string, staff: string) =>
  (await h.admin.query(`select staff_id from _public_booking_pick($1, $2, $3, $4, $5, $6)`, [A.tenantId, A.b1, konsul, at(d, time), new Date(at(d, time).getTime() + 1_800_000), staff])).rowCount;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); MGR = await person(A, "manager", A.b1); FO = await person(A, "fo_cashier", A.b1); FO2 = await person(A, "fo_cashier", A.b2);
  CS = await person(A, "central_cs"); FIN = await person(A, "finance"); BC = await person(A, "bc", A.b1);
  DOC = await person(A, "doctor", A.b1, A.b2); DOC2 = await person(A, "doctor", A.b1); DOC3 = await person(A, "doctor", A.b1);
  BOWN = await person(B, "owner");
  const all = [0, 1, 2, 3, 4, 5, 6];
  await as(OWN, (db) => setHours(db, A.b1, all.map((weekday) => ({ weekday, opens: "08:00", closes: "20:00" }))));
  await as(OWN, (db) => setHours(db, A.b2, all.map((weekday) => ({ weekday, opens: "08:00", closes: "20:00" }))));
  r1 = await as(OWN, (db) => upsertRoom(db, A.b1, { name: "Konsul 1", kind: "consultation" }));
  r2 = await as(OWN, (db) => upsertRoom(db, A.b1, { name: "Konsul 2", kind: "consultation" }));
  dev = await as(OWN, (db) => upsertDevice(db, A.b1, { type: "laser", label: "Laser 1" }));
  const k = await service("KONSUL", { resources: [{ kind: "room", code: "consultation" }] });
  const l = await service("LASER", { category: "laser_non_ablative", resources: [{ kind: "device", code: "laser" }] });
  konsul = k.versionId; laser = l.versionId;
  await as(OWN, (db) => setServices(db, A.b1, [k.itemId, l.itemId]));
  W = plus(monday(day(0)), 14);
  const shift = (p: P, d: string, starts: string, ends: string): ShiftRow => ({ staffId: p.staffId, date: d, starts, ends, kind: "work" });
  // Monday: the colleague works only in the morning. The other days all three doctors work the whole day.
  await as(OWN, (db) => setWeek(db, A.b1, W, [DOC.staffId, DOC2.staffId, DOC3.staffId], [shift(DOC, W, "08:00", "20:00"), shift(DOC2, W, "08:00", "12:00"),
    ...[1, 2, 3, 4, 5, 6].flatMap((i) => [shift(DOC, D(i), "08:00", "20:00"), shift(DOC2, D(i), "08:00", "20:00"), shift(DOC3, D(i), "08:00", "20:00")])]));
  await as(OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("a doctor drops out on a day with thirteen appointments", () => {
  const ids: string[] = [];
  let outage = "";
  it("closes the places at once, also online, and keeps every appointment", async () => {
    for (let i = 0; i < 13; i++) ids.push(await make(W, half(i), DOC, konsul, `Pasien ${String(i + 1).padStart(2, "0")}`));
    await as(FO, (db) => receiveDeposit(db, key(), ids[9], { method: "transfer", details: { bank: "BCA", reference: "REF-1" } }));
    expect((await as(FO, (db) => appointmentDetail(db, ids[9]))).deposit?.resultNow).toBe("moved_to_balance");
    expect(await publicPick(W, "16:00", DOC.staffId)).toBe(1);
    expect((await work(DOC, W)).every((r) => r.phase === "plan" && r.cause === null)).toBe(true);

    const k = key();
    const first = await start(DOC, W, "08:00", null, FO, k);
    outage = first.id;
    expect(first).toMatchObject({ count: 13, replayed: false });
    expect(await start(DOC, W, "08:00", null, FO, k)).toMatchObject({ id: outage, replayed: true }); // a double press is one record
    expect(await why(start(DOC, W, "09:00", null))).toBe("ERR_VERSION_CONFLICT:already_out");
    expect(await publicPick(W, "16:00", DOC.staffId)).toBe(0);
    expect((await as(FO, (db) => slots(db, { branchId: A.b1, versionId: konsul, date: W, staffId: DOC.staffId })))).toEqual([]);
    expect((await as(FO, (db) => openings(db, { branchId: A.b1, versionId: konsul, from: W, to: W }))).starts.some((s) => s.staff.includes(DOC.staffId))).toBe(false);
    const pt = await patient(A);
    expect(await why(as(FO, (db) => book(db, key(), { branchId: A.b1, patientId: pt, versionId: konsul, startsAt: at(W, "16:00"), staffId: DOC.staffId, channel: "phone" })))).toBe("ERR_VERSION_CONFLICT:slot_taken");
    expect((await h.admin.query(`select count(*)::int as c from appointments where id = any($1) and state = 'booked'`, [ids])).rows[0].c).toBe(13);
    expect((await as(FO, (db) => scheduleBoard(db, A.b1, W))).staff.find((s) => s.id === DOC.staffId)!.out).toHaveLength(1);
    expect((await as(FO, (db) => resourcesDown(db, A.b1))).find((x) => x.id === DOC.staffId)).toMatchObject({ cause: "out", count: 13 });
    // the manager's home counts the same rows; somebody who drops out later is not marked as gone yet
    expect(await as(FO, (db) => outagesAt(db, A.b1, "Asia/Jakarta"))).toEqual({ affected: { n: 13, href: `/jadwal/terdampak?cabang=${A.b1}` }, since: {} });
    expect((await as(DOC, (db) => outagesMine(db, W, W)))).toHaveLength(1);
    expect((await as(DOC2, (db) => outagesMine(db, W, W)))).toHaveLength(0);
  });

  it("hands the morning over in one press and offers the others real, different times", async () => {
    const g = groups(await work(DOC, W), "staff");
    expect([g.swap.length, g.offer.length]).toEqual([8, 5]); // the colleague leaves at 12.00
    for (const r of g.swap) expect(r.options.map((o) => o.id)).toEqual([DOC2.staffId]); // never the absent person
    const k = key();
    const r = await as(FO, (db) => takeOver(db, k, A.b1, [...g.swap, g.offer[0]].map((x) => x.id), null));
    expect(r.filter((x) => x.staff_id === DOC2.staffId)).toHaveLength(8);
    expect(r.find((x) => x.id === g.offer[0].id)).toMatchObject({ why: "none_free" });
    expect(await as(FO, (db) => takeOver(db, k, A.b1, [...g.swap, g.offer[0]].map((x) => x.id), null))).toEqual(r); // pressed twice
    const now = groups(await work(DOC, W), "staff");
    expect([now.swap.length, now.offer.length, now.tell.length]).toEqual([0, 5, 8]);

    const open = await as(FO, (db) => openings(db, { branchId: A.b1, versionId: konsul, from: W, to: D(7) }));
    const times = offers(now.offer, { [konsul]: open }, TZ, new Date());
    const seen = new Set<string>();
    for (const o of now.offer) {
      expect(times[o.id]).toHaveLength(3);
      for (const t of times[o.id]) {
        expect(t.staffId === DOC.staffId && t.startsAt < at(D(1), "00:00")).toBe(false);
        expect(seen.has(`${t.staffId}${t.startsAt.toISOString()}`)).toBe(false);
        seen.add(`${t.staffId}${t.startsAt.toISOString()}`);
      }
    }
    // Every offer can be saved as it stands: each patient takes the first of hers.
    const dp = now.offer.find((o) => o.id === ids[9])!;
    expect(dp.deposit).toEqual({ result: "waiting", amount: 200_000 }); // a clinic cause: never lost, the patient chooses
    for (const o of now.offer.slice(0, 4)) {
      const t = times[o.id][0];
      const moved = await as(FO, (db) => rescheduleShown(db, key(), o.id, t.startsAt, t.staffId, o.deposit?.result ?? "none"));
      expect(moved.deposit).toBe(o.id === ids[9] ? "waiting" : "none");
    }
    const last = now.offer[4];
    await as(FO, (db) => cancelAppointmentShown(db, key(), last.id, "Pasien tidak bisa di hari lain", last.deposit?.result ?? "none"));
    const after = groups(await work(DOC, W), "staff");
    expect([after.offer.length, after.done.filter((x) => x.how === "moved").length, after.done.filter((x) => x.how === "cancelled").length]).toEqual([0, 4, 1]);
    expect(after.done.find((x) => x.id === ids[9])!.to).not.toBeNull();
  });

  it("keeps what each patient said, once per call", async () => {
    const [a, b, c] = groups(await work(DOC, W), "staff").tell;
    const k = key();
    await as(FO, (db) => noteChange(db, k, a.id, "unanswered", 0));
    await as(FO, (db) => noteChange(db, k, a.id, "unanswered", 0));
    expect(await why(as(FO, (db) => noteChange(db, key(), a.id, "unanswered", 0)))).toBe("ERR_VERSION_CONFLICT:call_noted"); // the same call from another screen
    await as(FO, (db) => noteChange(db, key(), b.id, "agreed", 0));
    const rows = await work(DOC, W);
    expect(rows.find((x) => x.id === a.id)).toMatchObject({ phase: "tell", calls: 1, seen: 1 });
    expect(rows.find((x) => x.id === b.id)).toMatchObject({ phase: "done", state: "confirmed", how: "replaced" });
    expect((await as(FO, (db) => missedCalls(db, A.b1, W)))[b.id]).toBeUndefined(); // an agreement is no missed call
    // a call before the outage was known does not stand on the row, and does not block the next one
    const early = await make(D(1), "17:00", DOC);
    await as(FO, (db) => noteUnanswered(db, key(), early, 0));
    await new Promise((r) => setTimeout(r, 20));
    const o = await start(DOC, D(1), "16:00", "18:00");
    const row = (await work(DOC, D(1))).find((x) => x.id === early)!;
    expect(row).toMatchObject({ phase: "open", calls: 0, seen: 1 });
    expect(await why(as(FO, (db) => noteChange(db, key(), early, "agreed", 1)))).toBe("ERR_VERSION_CONFLICT:not_replaced");
    await as(FO, (db) => noteChange(db, key(), early, "unanswered", row.seen));
    expect((await work(DOC, D(1))).find((x) => x.id === early)).toMatchObject({ calls: 1, seen: 2 });
    await as(FO, (db) => endOutage(db, key(), o.id, A.b1));
    expect(c.phase).toBe("tell");
  });

  it("opens again when the person is back; what was handed over stays until it is handed back", async () => {
    const k = key();
    await as(FO, (db) => endOutage(db, k, outage, A.b1));
    await as(FO, (db) => endOutage(db, k, outage, A.b1));
    expect(await why(as(FO, (db) => endOutage(db, key(), outage, A.b1)))).toBe("ERR_VERSION_CONFLICT:outage_over");
    expect(await publicPick(W, "16:00", DOC.staffId)).toBe(1);
    expect((await as(FO, (db) => appointmentDetail(db, ids[0]))).performerId).toBe(DOC2.staffId);
    expect(await as(FO, (db) => takeOver(db, key(), A.b1, [ids[0]], DOC.staffId))).toEqual([{ id: ids[0], staff_id: DOC.staffId }]);
    expect((await as(FO, (db) => appointmentDetail(db, ids[0]))).performerId).toBe(DOC.staffId);
    // a healthy performer is not replaced from here
    expect(await as(FO, (db) => takeOver(db, key(), A.b1, [ids[0]], DOC2.staffId))).toEqual([{ id: ids[0], why: "still_works_here" }]);
  });
});

describe("rooms and devices", () => {
  it("move the appointment to another place of the kind; without one the patient gets another time", async () => {
    const a = await make(D(2), "09:00", DOC);
    const room = (await as(FO, (db) => appointmentDetail(db, a))).rooms[0].id;
    const l = await make(D(2), "10:00", DOC2, laser);
    await as(FO, (db) => receiveDeposit(db, key(), l, { method: "transfer", details: { bank: "BCA", reference: "REF-2" } }));
    const o = await as(FO, (db) => startOutage(db, key(), { branchId: A.b1, kind: "room", resourceId: room, from: `${D(2)} 08:00`, until: null, note: "Keran bocor" }));
    const d = await as(MGR, (db) => startOutage(db, key(), { branchId: A.b1, kind: "device", resourceId: dev, from: `${D(2)} 08:00`, until: null, note: null }));
    expect([o.count, d.count]).toEqual([1, 1]);
    const [row] = await as(FO, (db) => affectedWork(db, A.b1, { kind: "room", id: room }, D(2), D(2)));
    expect(row).toMatchObject({ id: a, phase: "open", cause: "out", place: room === r1 ? "Konsul 2" : "Konsul 1" });
    const k = key();
    const other = room === r1 ? r2 : r1;
    expect(await as(FO, (db) => swapPlace(db, k, A.b1, [a]))).toEqual([{ id: a, to: other }]);
    expect(await as(FO, (db) => swapPlace(db, k, A.b1, [a]))).toEqual([{ id: a, to: other }]);
    expect(await as(FO, (db) => swapPlace(db, key(), A.b1, [a]))).toEqual([{ id: a, why: "place_fine" }]);
    expect((await as(FO, (db) => appointmentDetail(db, a))).rooms.map((x) => x.id)).toEqual([other]);
    expect((await as(FO, (db) => affectedWork(db, A.b1, { kind: "room", id: room }, D(2), D(2))))[0]).toMatchObject({ phase: "done", how: "placed" });
    const [lr] = await as(FO, (db) => affectedWork(db, A.b1, { kind: "device", id: dev }, D(2), D(2)));
    expect(lr).toMatchObject({ phase: "open", place: null, deposit: { result: "waiting", amount: 200_000 } });
    expect((await as(FO, (db) => openings(db, { branchId: A.b1, versionId: laser, from: D(2), to: D(4) }))).starts).toEqual([]);
    // an end for the device: the days after it can be booked again
    await as(FO, (db) => changeOutage(db, key(), d.id, A.b1, `${D(3)} 12:00`));
    expect((await as(FO, (db) => openings(db, { branchId: A.b1, versionId: laser, from: D(2), to: D(4) }))).starts[0].startsAt).toEqual(at(D(3), "12:00"));
    for (const x of [o, d]) await as(FO, (db) => endOutage(db, key(), x.id, A.b1));
    expect((await as(FO, (db) => appointmentDetail(db, l))).deposit?.resultNow).toBe("moved_to_balance"); // usable again: the general rule
  });
});

describe("limits", () => {
  it("a person is closed for one day here; longer is a leave, which keeps the appointments too", async () => {
    expect(await why(as(FO, (db) => startOutage(db, key(), { branchId: A.b1, kind: "staff", resourceId: DOC3.staffId, from: `${D(3)} 09:00`, until: `${D(4)} 09:00`, note: null })))).toBe("ERR_INVALID_INPUT:until_day");
    expect(await why(start(DOC3, D(3), "12:00", "11:00"))).toBe("ERR_INVALID_INPUT:until");
    const a = await make(D(5), "09:00", DOC3);
    expect(await why(as(FO, (db) => addLeave(db, { branchId: A.b1, staffId: DOC3.staffId, kind: "sick", from: D(4), to: D(5), reason: "Izin mendadak", overAppointments: true })))).toMatch(/^ERR_FORBIDDEN/);
    await as(MGR, (db) => addLeave(db, { branchId: A.b1, staffId: DOC3.staffId, kind: "sick", from: D(4), to: D(5), reason: "Izin mendadak", overAppointments: true }));
    expect(await why(start(DOC3, D(5), "09:00", null))).toBe("ERR_VERSION_CONFLICT:already_away");
    expect((await work(DOC3, D(4), D(5)))).toMatchObject([{ id: a, phase: "open", cause: "away" }]);
    expect(JSON.stringify(await work(DOC3, D(4), D(5)))).not.toMatch(/sick|mendadak/i); // no kind and no reason of the absence
  });
  it("only the booking roles, of their own branch and clinic", async () => {
    const o = await start(DOC, D(6), "09:00", null);
    const a = await make(D(6), "09:00", DOC2);
    for (const p of [FIN, BC, DOC]) {
      expect(await why(start(DOC2, D(6), "09:00", null, p))).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(work(DOC, D(6), D(6), p))).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(p, (db) => outagesNow(db, A.b1)))).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(p, (db) => endOutage(db, key(), o.id, A.b1)))).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(p, (db) => takeOver(db, key(), A.b1, [a], null)))).toMatch(/^ERR_FORBIDDEN/);
    }
    for (const p of [FO2, BOWN]) {
      for (const f of [() => start(DOC2, D(6), "09:00", null, p), () => work(DOC, D(6), D(6), p), () => as(p, (db) => outagesNow(db, A.b1)), () => as(p, (db) => endOutage(db, key(), o.id, A.b1)),
        () => as(p, (db) => takeOver(db, key(), A.b1, [a], null)), () => as(p, (db) => swapPlace(db, key(), A.b1, [a])), () => as(p, (db) => noteChange(db, key(), a, "unanswered", 0))]) expect(await why(f())).toMatch(/^ERR_NOT_FOUND/);
    }
    // the other clinic with its own branch and our ids
    expect(await why(as(BOWN, (db) => startOutage(db, key(), { branchId: B.b1, kind: "staff", resourceId: DOC.staffId, from: null, until: null, note: null })))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(BOWN, (db) => endOutage(db, key(), o.id, B.b1)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await as(BOWN, (db) => affectedWork(db, B.b1, staffCause(DOC), D(6), D(6)))).toEqual([]);
    // the other branch where this doctor works sees it and may take it back
    expect(await as(FO2, (db) => outagesNow(db, A.b2))).toMatchObject([{ id: o.id, branch: "K1" }]);
    await as(FO2, (db) => endOutage(db, key(), o.id, A.b2));
    expect((await as(CS, (db) => outagesNow(db, A.b1))).some((x) => x.id === o.id)).toBe(false);
  });
  it("tells the manager, and never deletes a record", async () => {
    const o = await start(DOC, D(6), "10:00", "11:00");
    expect((await h.admin.query(`select recipient_role from notifications where type = 'resource_out' and subject_id = $1`, [o.id])).rows.map((r) => r.recipient_role)).toEqual(["manager"]);
    await expect(h.admin.query(`delete from resource_outages where id = $1`, [o.id])).rejects.toThrow(/never deleted/);
    await expect(h.admin.query(`update resource_outages set starts_at = starts_at - interval '1 day' where id = $1`, [o.id])).rejects.toThrow(/only the end/);
  });
});

describe("outside review 014 of 25 December", () => {
  it("a late patient who is still expected stays on the list after the end of the booked time", async () => {
    const a = await make(D(3), "15:00", DOC2);
    const room = (await as(FO, (db) => appointmentDetail(db, a))).rooms[0].id;
    const user = (await h.admin.query(`select tgrelid::regclass::text t, tgname from pg_trigger where tgrelid in ('appointments'::regclass, 'resource_reservations'::regclass) and not tgisinternal and tgenabled = 'A'`)).rows;
    for (const x of user) await h.admin.query(`alter table ${x.t} disable trigger ${x.tgname}`);
    try {
      for (const [t, id] of [["appointments", "id"], ["resource_reservations", "appointment_id"]]) await h.admin.query(`update ${t} set starts_at = clock_timestamp() - interval '40 minutes', ends_at = clock_timestamp() - interval '10 minutes' where ${id} = $1`, [a]);
    } finally { for (const x of user) await h.admin.query(`alter table ${x.t} enable always trigger ${x.tgname}`); }
    await h.admin.query(`insert into appointment_late_notes (tenant_id, branch_id, appointment_id, kind, expected_at, recorded_by, recorded_as) values ($1, $2, $3, 'expected', clock_timestamp() + interval '20 minutes', $4, 'fo_cashier')`, [A.tenantId, A.b1, a, FO.staffId]);
    const o = await as(FO, (db) => startOutage(db, key(), { branchId: A.b1, kind: "room", resourceId: room, from: null, until: `${day(1)} 23:00`, note: "Keran bocor" }));
    expect((await as(FO, (db) => resourcesDown(db, A.b1, 1))).find((x) => x.id === room)).toMatchObject({ cause: "out", count: 1 });
    await as(FO, (db) => endOutage(db, key(), o.id, A.b1));
  });
  it("a day of absence is the day of the branch that recorded it, also for a branch in another time zone", async () => {
    const T = await tenant();
    await h.admin.query(`update branches set timezone = 'Asia/Jayapura' where id = $1`, [T.b1]); // two hours ahead of K2
    const [f1, f2, m, d] = [await person(T, "fo_cashier", T.b1), await person(T, "fo_cashier", T.b2), await person(T, "owner"), await person(T, "doctor", T.b1, T.b2)];
    for (const b of [T.b1, T.b2]) await as(m, (db) => setHours(db, b, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "20:00" }))));
    await as(m, (db) => setWeek(db, T.b2, W, [d.staffId], [{ staffId: d.staffId, date: D(2), starts: "09:00", ends: "17:00", kind: "work" }]));
    // the whole Wednesday of K1 begins on Tuesday 22:00 at K2
    const o = await as(f1, (db) => startOutage(db, key(), { branchId: T.b1, kind: "staff", resourceId: d.staffId, from: `${D(2)} 00:00`, until: null, note: null }));
    expect((await h.admin.query(`select distinct branch_id from notifications where type = 'resource_out' and subject_id = $1 order by 1`, [o.id])).rows.map((r) => r.branch_id).sort()).toEqual([T.b1, T.b2].sort());
    await as(f2, (db) => changeOutage(db, key(), o.id, T.b2, `${D(2)} 12:00`)); // their Wednesday noon, still the same day at K1
    expect(new Date((await h.admin.query(`select ends_at from resource_outages where id = $1`, [o.id])).rows[0].ends_at)).toEqual(at(D(2), "12:00"));
    expect(await why(as(f2, (db) => changeOutage(db, key(), o.id, T.b2, `${D(2)} 22:30`)))).toBe("ERR_INVALID_INPUT:until_day");
  });
});
