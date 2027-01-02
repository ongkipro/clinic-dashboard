// Today at the demo clinics (HYG-DEMO-1): the visits that ended this morning, a patient at every step of the track, the appointments of
// today in all states, and the coming two weeks. The scenes are written for a morning of five hours that ends at the moment of seeding;
// seeded earlier in the day they are pressed together, never put in the future.
import { addToWaitlist } from "../../src/modules/scheduling/waitlist/waitlist.ts";
import { cancelAppointment, confirmAttendance, reschedule } from "../../src/modules/scheduling/appointments/appointments.ts";
import { type BookingChannel, book, slots } from "../../src/modules/scheduling/booking/booking.ts";
import { receiveDeposit } from "../../src/modules/cashier/deposits/deposits.ts";
import { openShift } from "../../src/modules/cashier/shifts/shifts.ts";
import { createRequest } from "../../src/modules/clinical/requests/requests.ts";
import { issueKasirInvoice, openKasirInvoice, requestVoid } from "../../src/modules/cashier/kasir/kasir.ts";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables.ts";
import { saveExam } from "../../src/modules/clinical/exam/exam.ts";
import { receiveGoods, savePurchaseOrder, sendPurchaseOrder } from "../../src/modules/purchasing/payables/payables.ts";
import { sendToBranch } from "../../src/modules/inventory/depots/depots.ts";
import { registerCaller } from "../../src/modules/patients/patients.ts";
import { getPublicBookingCatalog, getPublicBookingSlots, requestPublicBookingOtp, verifyPublicBookingOtpAndBook } from "../../src/modules/public-site/booking/db.ts";
import { advanceStage } from "../../src/modules/treatment/treatment.ts";
import { setVisitRoom } from "../../src/modules/treatment/record.ts";
import { dailyScans, type desk } from "./desk.ts";
import { key, type Planned, type series, type Team, type timeline, type VisitPlan, type visitSteps, wib, type World } from "./life.ts";

const MIN = 60_000;
const NOMINAL = 300; // minutes of the morning the scenes are written for
export const SITE = "klinik-estetika-demo";

/** `n` minutes after midnight. A demo seeded in the first twelve minutes of a day has them pressed together: always before the moment of seeding, always in this order. */
export const pastMidnight = (w: World, n: number) => {
  const midnight = wib(w.day(0), "00:00");
  return midnight + Math.min(n * MIN, ((w.realNow() - midnight) * n) / 12);
};

/** The hours today has had so far, in the 300 minutes the scenes are written for: `at(n)` is minute n of them. */
export function morningOf(w: World) {
  const end = w.realNow();
  const midnight = pastMidnight(w, 6); // never the moment of seeding itself: without any length two visits of one patient run through each other
  const start = Math.max(end - NOMINAL * MIN, end - midnight > 90 * MIN && end > wib(w.day(0), "09:15") ? wib(w.day(0), "07:45") : midnight);
  const scale = Math.max(0, end - start) / (NOMINAL * MIN);
  const at = (n: number) => start + n * MIN * scale;
  const late = new Date(end + 7 * 3_600_000).getUTCHours() >= 15; // the teams change branch at 15.00
  const teamAt = (branch: string): Team => w.teams[(branch === w.b1) !== late ? 0 : 1];
  return { end, start, at, scale, teamAt };
}

export function planToday(w: World, t: ReturnType<typeof timeline>, steps: ReturnType<typeof visitSteps>, office: ReturnType<typeof desk>, r: ReturnType<typeof series>, planned: Planned[]) {
  const { as } = w;
  const { CS, PUR, PH } = w.staff;
  const { end, at, scale, teamAt } = morningOf(w);
  const out = { today: 0, open: 0, bookedToday: 0, upcoming: 0, online: 0 };

  // Who comes today: the ones who were here longest ago, from their home branch.
  const last = new Map<number, number>();
  for (const p of planned) last.set(p.plan.patient, p.day);
  const busy = new Set<number>(); // everybody who comes today or whose appointment of today the desk works on
  const pool = [...last.keys()].filter((i) => !w.patients[i].guardian && !w.patients[i].photos).sort((a, b) => last.get(a)! - last.get(b)! || a - b);
  const next = (branch: string, wanted: (i: number) => boolean = () => true) => {
    const k = [wanted, () => true].map((ok) => pool.findIndex((i) => w.patients[i].home === branch && ok(i))).find((x) => x >= 0) ?? -1;
    if (k < 0) throw new Error("demo seed: no patient left for today");
    const i = pool.splice(k, 1)[0];
    busy.add(i);
    return i;
  };
  const tenders = ["edc", "qris_manual", "cash", "edc", "transfer"] as const;
  let turnOf = 0;
  const plan = (branch: string, service: string, o: Partial<VisitPlan> = {}): VisitPlan => ({ patient: o.patient ?? next(branch), branch, team: teamAt(branch), service, tender: tenders[turnOf++ % tenders.length], room: 0, ...o });

  // ── Booked yesterday for today ──
  const bookFor = async (branch: string, patientId: string, service: string, day: string, pick: (at: number) => boolean, channel: BookingChannel, o: { hold?: boolean; staffId?: string; last?: boolean } = {}) => {
    const versionId = w.services.get(service)!.versionId;
    const free = (await as(w.fo[branch], (db) => slots(db, { branchId: branch, versionId, date: day, staffId: o.staffId ?? null }), { branchId: branch })).filter((s) => pick(s.startsAt.getTime()));
    const s = o.last ? free.at(-1) : free[0];
    if (!s) return null;
    return (await as(w.fo[branch], (db) => book(db, key(), { branchId: branch, patientId, versionId, startsAt: s.startsAt, staffId: s.staffId, channel, hold: o.hold ?? false }), { branchId: branch })).appointmentId;
  };
  /** The first day that has what is asked for: which days are full follows the weekday of the seed. */
  const firstOf = async <R>(days: number[], ask: (d: number) => Promise<R | null | undefined>): Promise<R> => {
    for (const d of days) {
      const got = await ask(d);
      if (got) return got;
    }
    throw new Error(`demo seed: no free hour on the days ${days.join(", ")} from today`);
  };
  const evening = (m: number) => wib(w.day(-1), "17:05") + m * MIN;
  let booked = 0;
  const page: number[] = []; // may open the patient page this evening: booked for today at Kemang, and the desk does not touch the appointment itself
  const arrivalOf = (n: number, p: VisitPlan): VisitPlan => {
    let id: string | null = null;
    if (p.branch === w.b1) page.push(p.patient);
    t.plan(evening(booked++), async () => {
      const from = at(n) + 5 * MIN;
      id = await bookFor(p.branch, await w.patient(p.patient), p.service, w.day(0), (x) => x >= from && x <= from + 110 * MIN, booked % 3 ? "whatsapp" : "phone");
      if (id) out.bookedToday++;
    });
    return { ...p, appointment: () => id };
  };

  for (const branch of [w.b1, w.b2]) t.plan(at(0), async () => void (await as(w.fo[branch], (db) => openShift(db, key(), { branchId: branch, openingFloat: 500_000 }), { branchId: branch })));

  // ── Finished this morning ──
  const done = (n: number, p: VisitPlan) => {
    t.script(at(n), steps.full(p), scale);
    out.today++;
  };
  done(2, arrivalOf(2, plan(w.b1, "SVC-FAC-GLOW", { product: "PRD-SUN-50", promo: "GLOWDEMO10", nurse: true })));
  done(20, arrivalOf(20, plan(w.b1, "SVC-LASER-PICO", { room: 1 })));
  done(70, plan(w.b1, "SVC-FAC-ACNE", { rx: "OBT-KLIN", nurse: true, room: 1 }));
  done(8, arrivalOf(8, plan(w.b2, "SVC-FAC-GLOW", { product: "PRD-NIACIN" })));
  done(80, plan(w.b2, "SVC-FAC-HYDRA", { room: 1 }));
  done(90, plan(w.b2, "SVC-FAC-ACNE", { rx: "OBT-TRET", therapist: true }));
  t.script(at(60), steps.withAddition(plan(w.b1, "SVC-FAC-GLOW", { room: 1, nurse: true }), "SVC-PEEL-BRIGHT", 10), scale);
  out.today++;
  // One package, sold in Kemang and used in both branches on one day.
  const two = plan(w.b1, "SVC-FAC-GLOW", { buys: "glow", nurse: true });
  done(100, two);
  done(200, { ...two, branch: w.b2, team: teamAt(w.b2), buys: undefined, uses: "glow", room: 1, quick: true });

  // ── A patient at every step ──
  const scene = (n: number, p: VisitPlan, run: (visitId: string, o: { branchId: string }) => Promise<void>, booking = false) => {
    const v = booking ? arrivalOf(n, p) : p;
    out.open++;
    t.plan(at(n), async () => run(await steps.arrive(v), { branchId: v.branch }));
  };
  const version = (code: string) => w.services.get(code)!.versionId;
  /** From the door to a signed examination, consent included when asked. */
  const signed = async (v: VisitPlan, visitId: string, consent: boolean) => {
    await steps.intake(v, visitId);
    await steps.call(v, visitId, w.rooms[v.branch].consult);
    const examId = await steps.openVisitExam(v, visitId);
    const { planId, items } = await steps.examine(v, visitId, examId, [version(v.service)]);
    if (consent) await steps.consent(v, visitId, planId, w.patients[v.patient].guardian);
    return { planId, items };
  };
  const chosen = async (v: VisitPlan, visitId: string) => {
    const s = await signed(v, visitId, true);
    const product = v.product ? w.products.get(v.product)! : null;
    const { selectionId } = await steps.select(v, visitId, [{ planItemId: s.items[0] }, ...(product ? [{ catalogVersionId: product.versionId, quantity: "1" }] : [])]);
    const row = product ? await steps.selectionRow(v, selectionId, product.versionId) : null;
    return { ...s, lines: [{ itemId: w.services.get(v.service)!.itemId, quantity: 1 }, ...(product ? [{ itemId: product.itemId, quantity: 1, selectionItemId: row! }] : [])] };
  };
  const paid = async (v: VisitPlan, visitId: string) => {
    const c = await chosen(v, visitId);
    const b = await steps.bill(v, visitId, c.lines);
    await steps.pay(v, b.invoiceId, b.total);
    await steps.attribute(v, b.invoiceId);
    return { ...c, ...b };
  };
  for (const [k, branch] of [w.b1, w.b2].entries()) {
    const b1 = k === 0;
    // just arrived, a number in the hand
    const a = plan(branch, "SVC-FAC-HYDRA");
    scene(294 - k * 3, a, async () => {}, b1);
    // the consultant is writing the intake
    const b = plan(branch, "SVC-KONSUL");
    scene(283 - k * 3, b, async (id) => void (await steps.intake(b, id, false)));
    // waits for the doctor
    const c = plan(branch, "SVC-LASER-TONE", { patient: next(branch, (i) => i % 13 === 5) }); // with an allergy on file, when one is left
    scene(274 - k * 3, c, async (id) => void (await steps.intake(c, id)), true);
    // in the doctor's room: the examination is open
    const d = plan(branch, "SVC-PEEL-ACNE");
    scene(266 - k * 3, d, async (id, o) => {
      await steps.intake(d, id);
      await steps.call(d, id, w.rooms[branch].consult);
      const examId = await steps.openVisitExam(d, id);
      await as(d.team.doc, (db) => saveExam(db, key(), examId, { subjective: "Jerawat bertambah sejak seminggu.", objective: "Beberapa papul di pipi kanan." }), o);
    });
    // paid, a room is chosen
    const g = plan(branch, "SVC-FAC-GLOW", { ...(b1 ? { product: "PRD-SERUM-C" } : {}), nurse: true });
    scene(214 - k * 3, g, async (id, o) => {
      await paid(g, id);
      await as(g.team.nurse, (db) => setVisitRoom(db, key(), id, w.rooms[branch].treat[0], g.team.nurse.staffId), o);
    }, b1);
    // on the table
    // At Kemang somebody who had this laser before, and who told the doctor about the sun: the room shows the last settings and the answer.
    const again = (i: number) => planned.some((p) => p.plan.patient === i && p.plan.branch === branch && p.plan.service === "SVC-LASER-PICO");
    const h = plan(branch, b1 ? "SVC-LASER-PICO" : "SVC-RF-LIFT", { room: 1, ...(b1 ? { patient: next(branch, again), told: { sunburn: { a: "yes" as const, note: "akhir pekan lalu di pantai" }, infection: { a: "no" as const } } } : {}) });
    scene(205 - k * 3, h, async (id, o) => {
      const { items, planId } = await paid(h, id);
      t.plan(at(272 - k * 2), async () => {
        const execution = await steps.start(h, id, items[0]);
        t.plan(at(281 - k * 2), async () => void (await as(steps.performer(h), (db) => advanceStage(db, key(), execution, "procedure"), o)));
        // The patient asks for more while lying there: the doctor still has to decide.
        if (b1) t.plan(at(284), async () => void (await as(h.team.nurse, (db) => createRequest(db, key(), id, { kind: "addition", planId, catalogVersionId: version("SVC-FAC-HYDRA"), stage: 1, qty: 1, reason: "Pasien ingin menambah pembersihan wajah hari ini" }), o)));
      });
    }, !b1);
  }
  // A child with her mother: the examination is signed, the consent of the guardian is still missing.
  const child = w.patients.findIndex((p) => p.guardian && p.home === w.b2);
  const kid = plan(w.b2, "SVC-FAC-ACNE", { patient: child });
  scene(240, kid, async (id) => void (await signed(kid, id, false)));
  const e = plan(w.b1, "SVC-PEEL-BRIGHT");
  scene(246, e, async (id) => void (await signed(e, id, false)));
  // Chose the treatment, the bill is not made yet.
  for (const [n, branch] of [[237, w.b1], [243, w.b2]] as const) {
    const ready = plan(branch, "SVC-FAC-GLOW", { product: "PRD-SUN-50" });
    scene(n, ready, async (id) => void (await chosen(ready, id)));
  }
  // At the cashier: a bill that is not paid, one that is paid in part, one that has to be withdrawn.
  const unpaid = plan(w.b1, "SVC-FAC-HYDRA", { product: "PRD-MOIST-C" });
  scene(228, unpaid, async (id) => void (await steps.bill(unpaid, id, (await chosen(unpaid, id)).lines)));
  const part = plan(w.b1, "SVC-INJ-BOOSTER", { tender: "edc" });
  scene(221, part, async (id) => {
    const b = await steps.bill(part, id, (await chosen(part, id)).lines);
    await steps.pay(part, b.invoiceId, 1_000_000);
  });
  const wrong = plan(w.b2, "SVC-PEEL-BRIGHT");
  scene(232, wrong, async (id, o) => {
    const b = await steps.bill(wrong, id, (await chosen(wrong, id)).lines);
    await as(w.fo[w.b2], (db) => requestVoid(db, key(), b.invoiceId, "Harga belum memakai paket pasien"), o);
  });
  // The treatment is over: one product waits to be prepared, one medicine is prepared and waits for the patient.
  for (const [n, p] of [[150, plan(w.b1, "SVC-FAC-ACNE", { product: "PRD-ACNE-GEL", nurse: true })], [158, plan(w.b1, "SVC-FAC-GLOW", { rx: "OBT-TRET", therapist: true, room: 1 })]] as const) {
    t.script(at(n), steps.full({ ...p, until: p.rx ? "prepared" : "finished" }), scale);
    out.open++;
  }
  const waiting = plan(w.b2, "SVC-FAC-HYDRA", { rx: "OBT-KLIN", therapist: true });
  t.script(at(150), steps.full({ ...waiting, until: "ordered" }), scale);
  out.open++;

  // ── Money that goes back: bought at the counter, not taken along; the manager decides ──
  t.plan(at(190), async () => {
    const p = plan(w.b1, "SVC-KONSUL");
    const item = w.services.get("SVC-FAC-HYDRA")!;
    const fo = w.fo[w.b1];
    const pid = await w.patient(p.patient);
    const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    const { total } = await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item.itemId, quantity: 1 }]));
    await steps.pay(p, invoiceId, total);
    t.plan(at(250), async () => {
      const line = (await w.owner.query<{ id: string }>(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id;
      await as(fo, (db) => requestRefund(db, key(), line, { amount: total, destination: "cash", reason: "Pasien batal melakukan perawatan" }));
    });
  });

  // ── The other appointments of today ──
  const later = end + 65 * MIN;
  for (const [k, what] of (["missed", "confirm", "cancel", "move", "plain", "plain2"] as const).entries()) {
    const branch = k === 4 ? w.b2 : w.b1;
    const i = next(branch);
    if (what === "plain2") page.splice(1, 0, i);
    else if (what !== "plain") w.steered.push(i);
    t.plan(evening(30 + k), async () => {
      const window = what === "missed" ? (x: number) => x > at(30) && x < end - 75 * MIN : (x: number) => x > later;
      const service = k % 2 ? "SVC-FAC-GLOW" : "SVC-FAC-HYDRA";
      const id = (await bookFor(branch, await w.patient(i), service, w.day(0), window, k % 2 ? "whatsapp" : "phone", { last: k > 3 })) ??
        // seeded in the evening: today has no later hour, tomorrow's is moved
        (what === "move" ? await bookFor(branch, await w.patient(i), service, w.day(1), () => true, "phone") : null);
      if (id) out.bookedToday++;
      if (what === "confirm" && id) t.plan(at(5), async () => void (await as(w.fo[branch], (db) => confirmAttendance(db, key(), id))));
      if (what === "cancel" && id) t.plan(at(40), async () => void (await as(w.fo[branch], (db) => cancelAppointment(db, key(), id, "Pasien sedang sakit"))));
      if (what === "missed" && id) t.plan(end - 10 * MIN, async () => void (await steps.noShow(branch, id)));
      if (what === "move" && id)
        t.plan(at(50), async () => {
          const s = await firstOf([2, 3, 4, 5, 6], async (d) => {
            const free = await as(w.fo[branch], (db) => slots(db, { branchId: branch, versionId: version(service), date: w.day(d) }));
            return free[Math.min(3, free.length - 1)];
          });
          await as(w.fo[branch], (db) => reschedule(db, key(), id, s.startsAt, s.staffId));
        });
    });
  }

  // ── The coming two weeks ──
  const known = [...last.keys()].filter((i) => !w.patients[i].guardian);
  const want = ["SVC-FAC-GLOW", "SVC-FAC-HYDRA", "SVC-PEEL-BRIGHT", "SVC-LASER-PICO", "SVC-INJ-TOXIN", "SVC-RF-LIFT", "SVC-LASER-TONE"];
  let turn = 0;
  for (let d = 1; d <= 14; d++)
    for (const branch of [w.b1, w.b2])
      for (let k = 0; k < (d <= 5 ? 3 : d <= 10 ? 2 : 1); k++) {
        const n = turn++;
        const hour = r.int(8, 19);
        t.plan(at(6 + (n * 2) % 270), async () => {
          const i = known[(n * 7 + 3) % known.length];
          const from = wib(w.day(d), `${String(hour).padStart(2, "0")}:00`);
          const day = w.day(d);
          const id = (await bookFor(branch, await w.patient(i), want[n % want.length], day, (x) => x >= from, (["whatsapp", "phone", "staff"] as const)[n % 3])) ??
            (await bookFor(branch, await w.patient(i), want[n % want.length], day, () => true, "whatsapp"));
          if (!id) return;
          out.upcoming++;
          if (d === 1 && k < 2) await as(w.fo[branch], (db) => confirmAttendance(db, key(), id), { branchId: branch });
          if (n === 17) await as(w.fo[branch], (db) => cancelAppointment(db, key(), id, "Pasien meminta jadwal ulang pekan depan"), { branchId: branch });
        });
      }
  t.plan(at(55), async () => {
    // A deposit holds the hour of a laser treatment.
    const holder = await w.patient(known[5]);
    const id = await firstOf([6, 7, 8, 9], (d) => bookFor(w.b1, holder, "SVC-LASER-PICO", w.day(d), () => true, "whatsapp", { hold: true }));
    await as(w.fo[w.b1], (db) => receiveDeposit(db, key(), id, { method: "cash", cashTendered: 300_000 }));
    steps.drawerAdd(w.b1, 300_000);
    for (const [branch, n, code] of [[w.b1, 0, "SVC-LASER-PICO"], [w.b1, 1, "SVC-INJ-TOXIN"], [w.b2, 0, "SVC-FAC-GLOW"]] as const) {
      const patientId = await w.patient(known.filter((i) => w.patients[i].home === branch)[n]);
      await as(CS, (db) => addToWaitlist(db, key(), { branchId: branch, patientId, itemId: w.services.get(code)!.itemId }));
    }
    // Someone new on the telephone: only name, birth date and number are known.
    const caller = await as(w.fo[w.b1], (db) => registerCaller(db, key(), { full_name: "Tiara Kencana", birth_date: "1995-06-20", sex: "female", phone: "+6281100009301", branch_id: w.b1 }, null));
    if (!caller.ok) throw new Error(`demo seed caller refused: ${caller.code}`);
    await bookFor(w.b1, caller.patientId, "SVC-KONSUL", w.day(1), () => true, "phone", { last: true });
    out.upcoming++;
  });
  // Bookings from the clinic's own public page, with the code of the mock message provider.
  const online = [["Wulandari Putri Ayu", "1996-02-14", 1, 2], ["Prasetyo Adi", "1990-08-03", 0, 3], ["Marlina Dewanti", "1987-11-19", 1, 5]] as const;
  for (const [k, [name, birth, branchNo, day]] of online.entries())
    t.plan(k < 2 ? evening(60 + k) : at(118), async () => {
      const c = await getPublicBookingCatalog(w.pool, SITE);
      if (c.state !== "open") throw new Error("demo seed: the public page is not open");
      const treatment = c.treatments[k % c.treatments.length];
      const branch = c.branches[branchNo % c.branches.length];
      const s = await getPublicBookingSlots(w.pool, { slug: SITE, treatmentSlug: treatment.slug, branchSlug: branch.slug, date: w.day(day) });
      if (!s.slots.length) return;
      const intentToken = `demo-intent-${k}-${key()}`;
      const phoneE164 = `+62811000094${String(k + 1).padStart(2, "0")}`;
      const asked = await requestPublicBookingOtp(w.pool, { slug: SITE, treatmentSlug: treatment.slug, branchSlug: branch.slug, slotStartIso: s.slots[Math.min(4, s.slots.length - 1)].startsAt, sourceTag: "situs-perawatan", phoneE164, patientName: name, birthDate: birth, sex: k === 1 ? "male" : "female", otpCode: "482915", intentToken, clientIp: `203.0.113.${230 + k}` });
      if (asked.state !== "otp_sent") throw new Error(`demo seed online booking: ${asked.state}`);
      const got = await verifyPublicBookingOtpAndBook(w.pool, { slug: SITE, intentToken, otpCode: "482915", commandKey: key() });
      out.online++;
      if (!("state" in got) || got.state === "not_found") throw new Error("demo seed online booking was not taken");
    });

  // ── The desk today ──
  t.plan(at(28), async () => {
    const o = { branchId: w.b1 };
    const code = "PRD-SUN-50";
    const { poId } = await as(PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: w.supplier, branchId: w.b1, expectedDate: w.day(0), note: "Tabir surya untuk akhir pekan", lines: [{ itemId: w.stock.get(code)!, quantity: "10", unitPrice: w.costs.get(code)! }] }));
    await as(PUR, (db) => sendPurchaseOrder(db, key(), poId));
    await as(PH, (db) => receiveGoods(db, key(), w.b1, { supplierId: w.supplier, poId, deliveryNote: "SJ-DEMO-301", lines: [{ itemId: w.stock.get(code)!, batchNo: "SUN-HARI-INI", expiry: w.day(420), quantity: "10", unitCost: w.costs.get(code)! }] }), o);
    const open = await as(PUR, (db) => savePurchaseOrder(db, key(), null, { supplierId: w.supplier, branchId: w.b1, expectedDate: w.day(5), note: "Masker pasca-laser", lines: [{ itemId: w.stock.get("PRD-MASK-HYD")!, quantity: "40", unitPrice: 40_000 }] }));
    await as(PUR, (db) => sendPurchaseOrder(db, key(), open.poId));
    await office.openVial();
    const batchId = (await w.owner.query<{ id: string }>(`select b.id from stock_batches b join batch_holdings h on h.batch_id = b.id where b.item_id = $1 and b.branch_id = $2 and h.depot_id = $3 and h.quantity >= 4 order by b.expiry limit 1`, [w.stock.get("PRD-MOIST-C"), w.b1, w.mainDepot[w.b1]])).rows[0]?.id;
    if (batchId) await as(PH, (db) => sendToBranch(db, key(), { fromDepotId: w.mainDepot[w.b1], toBranchId: w.b2, lines: [{ batchId, quantity: "3" }] }), o);
  });
  t.plan(at(35), async () => {
    await office.expenseToday(w.b1, 145_000, "Buah dan air minum ruang tunggu");
    await office.expenseToday(w.b2, 210_000, "Isi ulang perlengkapan kebersihan");
    await office.leadToday();
  });
  t.plan(at(296), () => office.conversations(Date.now()));
  t.plan(at(1), async () => {
    await dailyScans(w.pool, w.day(0));
  });
  return { out, page, busy };
}
