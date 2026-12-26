// Pasien yang Hilang (PF-6, 0535): the names are the patients K21 counts, a task is never made twice, who may not be called is left out with the reason, and the return
// of patients per person and first treatment. The clock of the database moves (scripts/demo/clock.ts), so every visit and treatment runs through the real commands.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }) }));
process.env.DEPLOY_ENV = "local";
const { installDemoClock } = await import("../../scripts/demo/clock");
const { CommandError } = await import("../../src/lib/command");
const { followupList, updateFollowup } = await import("../../src/modules/crm/followups/followups");
const { runFollowupScan } = await import("../../src/modules/crm/followups/scan");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { resolveContext } = await import("../../src/modules/org/identity");
const { grantConsent, publishConsentText } = await import("../../src/modules/patients/consents/consents");
const { heldBy, lostPatients, makeLostFollowups, patientReturn } = await import("../../src/modules/reporting/lost");
const { read } = await import("../../src/modules/reporting/reports/readers");
const { makeFollowups } = await import("../../src/app/(app)/laporan/pasien-hilang/actions");
const { asked, loadLost } = await import("../../src/app/(app)/laporan/pasien-hilang/data");
const { key, packageWorld } = await import("../packages/package-world");
type P = import("../packages/package-world").P;

let w: Awaited<ReturnType<typeof packageWorld>>;
let clock: Awaited<ReturnType<typeof installDemoClock>>;
let CS: P; let MKT: P;
let ana: string; let budi: string; let citra: string; let dewi: string; let fitri: string;
const DAY = 86_400_000, start = Date.now() - 128 * DAY; // the clock never passes the real one
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(clock.now()));
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : String(e)));
const list = (p: P, branch: string | null = null) => w.as(p, (db) => lostPatients(db, today(), branch));
const names = (l: Awaited<ReturnType<typeof list>>) => l.rows.map((r) => r.name).sort();
const make = (p: P, ids: string[], bc = false, k = key()) => w.as(p, (db) => makeLostFollowups(db, k, ids, bc));
const tasks = (id: string) => sql(`select step, role_queue, assignee_staff_id, state from followups where rule_code = 'dormant' and patient_id = $1 order by created_at`, [id]);
async function leave(v: string) {
  await sql(`update visits set closed_at = now(), closed_by = checked_in_by, payment = case when payment in ('in_progress','blocked') then 'done' else payment end, dispensing = case when dispensing in ('in_progress','blocked') then 'done' else dispensing end,
    treatment = case when treatment in ('in_progress','blocked') then 'done' else treatment end where id = $1 and closed_at is null`, [v]);
}

beforeAll(async () => {
  w = await packageWorld(async (owner) => {
    clock = await installDemoClock(owner, new Date(start - DAY).toISOString().slice(0, 10));
    await clock.to(start - DAY / 4);
  });
  io.pool = w.app;
  [CS, MKT] = [await w.person(w.A, "central_cs"), await w.person(w.A, "marketing")];
  const three = await w.packageItem("TIGA", 1_500_000, [{ serviceItemId: w.facial, count: 3 }]);
  const text = (await w.as(w.OWN, (db) => publishConsentText(db, { purpose: "marketing_wa", body: "Saya setuju menerima promosi." }))).id;
  const { b1, b2 } = w.A;
  [ana, budi, citra, dewi, fitri] = [await w.patient(w.A, b1, "Ana Hilang"), await w.patient(w.A, b1, "Budi Hilang"), await w.patient(w.A, b1, "Citra Hilang"), await w.patient(w.A, b1, "Dewi Kembali"), await w.patient(w.A, b2, "Fitri Hilang")];
  await clock.to(start);
  for (const pid of [ana, citra, dewi]) await w.as(w.FO, (db) => grantConsent(db, key(), { patientId: pid, purpose: "marketing_wa", textId: text, channel: "in_person" }));
  await w.as(w.FO2, (db) => grantConsent(db, key(), { patientId: fitri, purpose: "marketing_wa", textId: text, channel: "in_person" }));
  const pkgs = new Map<string, string>();
  for (const pid of [ana, budi, citra, dewi, fitri]) {
    const fo = pid === fitri ? w.FO2 : w.FO;
    pkgs.set(pid, (await w.sell(fo, pid, three, 1_500_000)).pkg);
    const done = await w.perform(pid, pkgs.get(pid)!, fo);
    if (pid === ana) await sql(`insert into guiding_bc_assignments (tenant_id, care_plan_id, staff_id, state, source, effective_from) select v.tenant_id, cp.id, $2, 'active', 'selection', now() from visits v join care_plans cp on cp.patient_id = v.patient_id where v.id = $1`, [done.visit, w.BC.staffId]);
    await leave(done.visit);
  }
  // Ana came by appointment that day: an appointment she already used is not a coming one (0625)
  await sql(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
    values ($1, $2, $3, $4, $5, now(), now() + interval '30 minutes', 'booked', 'phone', $5, 'fo_cashier')`, [w.A.tenantId, b1, ana, w.facialV, w.DOC.staffId]);
  await sql(`update appointments set state = 'arrived', state_changed_at = now(), state_changed_by = $2 where patient_id = $1`, [ana, w.FO.staffId]);
  await clock.to(start + 20 * DAY);
  await leave(await w.visit(dewi, b1)); // she came back, to nobody in particular
  await clock.to(start + 95 * DAY);
  await sql(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
    values ($1, $2, $3, $4, $5, now() + interval '2 days', now() + interval '2 days 30 minutes', 'booked', 'phone', $5, 'fo_cashier')`, [w.A.tenantId, b1, citra, w.facialV, w.DOC.staffId]);
}, 240_000);
afterAll(async () => { await clock?.remove(); await w?.close(); });

describe("the names behind K21", () => {
  it("lists exactly the patients the figure counts, for the clinic and for a branch", async () => {
    for (const branch of [null, w.A.b1, w.A.b2]) {
      const [l, k] = [await list(w.OWN, branch), await w.as(w.OWN, (db) => read.k21(db, { asOf: today(), branchId: branch }))];
      expect({ n: l.lost, of: l.active, rows: l.rows.length }).toEqual({ n: (k.churned as { value: number }).value, of: (k.active as { value: number }).value, rows: l.lost });
    }
    expect(names(await list(w.OWN))).toEqual(["Ana Hilang", "Budi Hilang", "Citra Hilang", "Fitri Hilang"]);
  });
  it("says what the caller needs: last treatment, performer, money, open sessions, the reason not to call", async () => {
    const row = (await list(w.OWN)).rows.find((r) => r.patient_id === ana)!;
    expect(row).toMatchObject({ treatment: "Facial Paket", spent: 1_500_000, sessions: 2, task: null, contact: "ok" });
    expect(row.performer).toBeTruthy(); expect(row.bc).toBeTruthy();
    const by = Object.fromEntries((await list(w.OWN)).rows.map((r) => [r.name, heldBy(r, clock.now())]));
    expect(by).toEqual({ "Ana Hilang": null, "Budi Hilang": "no_promo", "Citra Hilang": "has_appointment", "Fitri Hilang": null });
  });
  it("gives CS no money, the manager only his branch, nobody else anything", async () => {
    const cs = await list(CS);
    expect(cs.lost).toBe(4); expect(cs.rows.every((r) => r.spent === null && !r.spent_known)).toBe(true);
    expect(names(await list(w.MGR))).toEqual(["Ana Hilang", "Budi Hilang", "Citra Hilang"]);
    expect(await why(list(w.MGR, w.A.b2))).toBe("ERR_NOT_FOUND");
    for (const p of [w.FO, w.DOC, w.BC, MKT, w.AU, w.FIN]) expect(await why(list(p)), p.role).toBe("ERR_FORBIDDEN");
    expect((await w.as(w.BOWN, (db) => lostPatients(db, today(), null))).lost).toBe(0);
    expect(await why(w.as(w.BOWN, (db) => lostPatients(db, today(), w.A.b1)))).toBe("ERR_NOT_FOUND");
  });
});

describe("who keeps patients", () => {
  it("counts a patient once per person, from the first visit, with the 90 days over", async () => {
    const r = await w.as(w.OWN, (db) => patientReturn(db, today(), null, "performer"));
    expect(r.rows).toEqual([expect.objectContaining({ key: w.DOC.staffId, seen: 5, d30: 1, d60: 1, d90: 1, same: 0 })]); // Dewi came back, not to the doctor
    expect((await w.as(w.OWN, (db) => patientReturn(db, today(), null, "service"))).rows).toEqual([expect.objectContaining({ key: w.facial, name: "Facial Paket", seen: 5, d30: 1, same: 0 })]);
    expect((await w.as(w.OWN, (db) => patientReturn(db, today(), null, "bc"))).rows).toEqual([expect.objectContaining({ key: w.BC.staffId, seen: 1, d90: 0 })]);
    expect((await w.as(w.MGR, (db) => patientReturn(db, today(), null, "performer"))).rows[0].seen).toBe(4);
    for (const p of [CS, w.DOC, w.FIN]) expect(await why(w.as(p, (db) => patientReturn(db, today(), null, "performer"))), p.role).toBe("ERR_FORBIDDEN");
    expect((await w.as(w.BOWN, (db) => patientReturn(db, today(), null, "performer"))).rows).toEqual([]);
  });
});

describe("Buat Tindak Lanjut", () => {
  it("refuses the wrong role, another branch and another clinic, and writes nothing", async () => {
    for (const p of [w.FO, w.BC, MKT]) expect(await why(make(p, [ana])), p.role).toBe("ERR_FORBIDDEN");
    expect(await why(make(w.MGR, [ana, fitri]))).toBe("ERR_NOT_FOUND");
    expect(await why(make(w.BOWN, [ana]))).toBe("ERR_NOT_FOUND");
    expect(await why(make(w.OWN, []))).toBe("ERR_INVALID_INPUT");
    expect(await tasks(ana)).toEqual([]);
  });
  it("makes one task for the BC, says who was left out, and a second press or the nightly scan makes no second one", async () => {
    const k = key();
    const first = await make(w.MGR, [ana, budi, citra], true, k);
    expect(first.result).toEqual({ made: 1, to_bc: 1, left: expect.arrayContaining([{ name: "Budi Hilang", why: "no_promo" }, { name: "Citra Hilang", why: "has_appointment" }]) });
    expect(await make(w.MGR, [citra, ana, budi], true, k)).toEqual({ result: first.result, replayed: true });
    expect((await make(CS, [ana])).result).toEqual({ made: 0, to_bc: 0, left: [{ name: "Ana Hilang", why: "has_task" }] });
    await runFollowupScan(w.worker, today());
    expect(await tasks(ana)).toEqual([expect.objectContaining({ role_queue: "bc", assignee_staff_id: w.BC.staffId, state: "open" })]);
    expect((await w.as(w.BC, (db) => followupList(db))).followups.map((f) => f.patient_id)).toContain(ana); // the BC finds it in her own list
  });
  it("leaves a patient alone for 30 days after a call, then allows another round, to CS when nobody accompanies him", async () => {
    const done = async () => { for (const { id } of await sql(`select id from followups where patient_id = $1 and state = 'open'`, [ana])) await w.as(w.MGR, (db) => updateFollowup(db, key(), id as string, { action: "done", outcome: "tidak_merespons" })); };
    await done(); // the scan also asked about her package: that open task holds her back too
    expect((await make(CS, [ana])).result.left).toEqual([{ name: "Ana Hilang", why: "just_called" }]);
    await clock.to(start + 127 * DAY);
    expect((await make(CS, [ana])).result.made).toBe(1);
    expect((await tasks(ana)).map((t) => t.role_queue)).toEqual(["bc", "cs"]);
  });
  it("answers the page: names for a reader, and an action that keeps the key when nobody is ticked", async () => {
    io.ctx = await resolveContext(w.app, CS.acc, { tenantId: CS.tenantId, actingRole: "central_cs" });
    const d = await loadLost(asked({ per: today() }, today()));
    expect(d.kind === "ok" && d.lost!.rows.some((r) => r.patient_id === fitri)).toBe(true);
    expect((await loadLost(asked({ tampil: "kembali" }, today()))).kind).toBe("forbidden");
    expect((await loadLost(asked({ cabang: w.B.b1 }, today()))).kind).toBe("not-found");
    const f = new FormData(); f.set("key", key()); f.set("who", "cs");
    expect(await makeFollowups({ n: 3 }, f)).toEqual({ error: "Centang paling sedikit satu pasien.", n: 3 });
    f.append("patient", fitri);
    expect((await makeFollowups({}, f)).error).toBeTruthy(); // no rendered context in the form
    const c = renderedContext(io.ctx as never);
    f.set("ctx_t", c.t); f.set("ctx_r", c.r); f.set("ctx_b", c.b);
    const before = (await tasks(fitri)).length;
    expect((await makeFollowups({}, f)).ok).toMatch(before ? /^Tidak ada tindak lanjut baru\. Tidak dibuat: Fitri Hilang/ : /^1 tindak lanjut dibuat, untuk CS\.$/);
    expect((await tasks(fitri)).filter((t) => t.state === "open")).toHaveLength(1);
  });
});
