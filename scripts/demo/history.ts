// HYG-AUDIT-104, local presentation demo only: the history phase. The base seed's clinic runs day by day from the base seed's own
// day (its "today", ~100 days ago) up to now on the demo clock (clock.ts, libfaketime: PostgreSQL and this process read the same
// offset), the other brands from their onboarding (brands.ts), and the server billing (billing.ts). Every fact goes through the
// application's writers at the time it happens, so created_at, issued_at, received_at and the ledger dates are those of its
// day; the clock only moves forward and stays inside business hours. The plan is pure and deterministic (history-plan.ts).
import { issueKasirInvoice, kasirInvoice, openKasirInvoice, receivePayment, type Tender } from "../../src/modules/cashier/kasir/kasir.ts";
import { collectReceivable, convertToReceivable, requestRefund } from "../../src/modules/cashier/receivables/receivables.ts";
import { getShift, myShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts.ts";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints.ts";
import { attributeSale, openBatch } from "../../src/modules/commission/commission.ts";
import { createLead, setLeadStage } from "../../src/modules/crm/leads/leads.ts";
import { recordSurvey } from "../../src/modules/crm/surveys/surveys.ts";
import { recordExpense } from "../../src/modules/expenses/expenses.ts";
import { issueMaterials, requestMaterials } from "../../src/modules/inventory/materials/materials.ts";
import { reserveSession, topUpBalance } from "../../src/modules/packages/packages.ts";
import { registerPatient, sealIdentity, type RegistrationFields } from "../../src/modules/patients/patients.ts";
import { CHECKS, confirmSelection, handOver, prepareDispensing } from "../../src/modules/pharmacy/pharmacy.ts";
import { receiveGoods, recordInvoice, recordPayment, savePurchaseOrder, sendPurchaseOrder } from "../../src/modules/purchasing/payables/payables.ts";
import { cancelAppointment, markNoShow } from "../../src/modules/scheduling/appointments/appointments.ts";
import { book, slots } from "../../src/modules/scheduling/booking/booking.ts";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment.ts";
import { walkIn } from "../../src/modules/visits/queue/queue.ts";
import { checkIn, closeVisit } from "../../src/modules/visits/visits.ts";
import { DemoBilling, lateInvoiceIssueDate, openBillingGates, type BillingSummary } from "./billing.ts";
import { BRANDS, goLiveBrand, offsetOf, prepareBrand, requestDemo, type PreparedBrand } from "./brands.ts";
import { addDays, planHistory, prng, toMin, type Pay, type PlanDay, type PlannedVisit, type Shift } from "./history-plan.ts";
import { actorOf, clinicalVisit, drainLedger, ensureVendorLogins, rosterWeeks, ymdIn, type Actor, type Ctx, type RosterWindow, type Tenant } from "./presentation.ts";

export type HistorySummary = {
  from: string;
  to: string;
  days: number;
  visits: number;
  bookings: number;
  cancelled: number;
  noShows: number;
  receivablesOpen: number;
  refunds: number;
  packagesSold: number;
  topUps: number;
  expenses: number;
  purchaseOrders: number;
  complaints: number;
  leads: number;
  photos: number;
  brands: string[];
  billing: BillingSummary;
  seconds: number;
};

type Br = {
  id: string;
  code: string;
  tz: string;
  shift: Shift;
  rooms: string[];
  depot: string;
  roomDepot: { depotId: string; roomId: string } | null;
  patients: string[];
  stock: Map<string, number>;
  lastClosed: { visitId: string; patientId: string } | null;
};
type Pkg = { id: string; patientId: string; service: string; remaining: number };
type Step = { at: Date; order: number; run: () => Promise<void> };

const COMPLAINTS: Record<string, string> = {
  "SVC-FAC-GLOW": "Kulit kusam dan kurang lembap",
  "SVC-FAC-HYDRA": "Komedo dan pori tersumbat",
  "SVC-FAC-ACNE": "Jerawat meradang di pipi",
  "SVC-PEEL-BRIGHT": "Warna kulit tidak merata",
  "SVC-PEEL-ACNE": "Jerawat berulang di dahi",
  "SVC-LASER-PICO": "Flek hitam di area pipi",
  "SVC-LASER-TONE": "Bekas jerawat kecokelatan",
  "SVC-INJ-BOOSTER": "Kulit kering dan garis halus",
  "SVC-INJ-FILLER": "Evaluasi volume area bawah mata",
  "SVC-INJ-BOTOX": "Kerutan di dahi saat berekspresi",
  "SVC-RF-LIFT": "Kulit wajah terasa kendur",
  "SVC-KONSUL": "Konsultasi rencana perawatan kulit",
};
const TREAT_TICK: Record<string, number> = { "SVC-KONSUL": 8, "SVC-LASER-PICO": 12, "SVC-LASER-TONE": 12, "SVC-INJ-FILLER": 12 };
const FEMALE = ["Ayu", "Bunga", "Citra", "Dewi", "Eka", "Fitri", "Gita", "Hana", "Indah", "Jihan", "Kirana", "Laras", "Maya", "Nadia", "Putri", "Rani", "Sari", "Tiara", "Vina", "Wulan", "Yuni", "Zahra"];
const MALE = ["Adi", "Bima", "Dimas", "Fajar", "Galih", "Hendra", "Irfan", "Joko", "Rizal", "Teguh", "Wahyu", "Yoga"];
const LAST = ["Anggraini", "Kusumawati", "Pratiwi", "Lestari", "Wulandari", "Permata", "Santoso", "Wijaya", "Saputra", "Hidayat", "Nugroho", "Firmansyah", "Maharani", "Puspitasari", "Rahmawati", "Setiawan"];
const BANKS = ["BCA", "Mandiri", "BNI", "BRI"];
const LEAD_SOURCES = ["instagram", "whatsapp", "tiktok", "website", "referral"] as const;
const RESTOCK: Record<string, number> = { "PRD-SUN-50": 8, "PRD-SERUM-C": 6, "PRD-WASH-G": 6, "PRD-MASK-HYD": 25 };
const UNIT_COST: Record<string, number> = { "PRD-SUN-50": 90_000, "PRD-SERUM-C": 130_000, "PRD-WASH-G": 65_000, "PRD-MASK-HYD": 40_000 };

const at = (ymd: string, hhmm: string, tz: string) => new Date(`${ymd}T${hhmm}:00${offsetOf(tz)}`);
const dow = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const roundTo = (n: number, step: number) => Math.max(step, Math.round(n / step) * step);

// One tenant's daily operations: its branches, patients, packages and balances as the history makes them.
class Clinic {
  readonly branches: Br[] = [];
  readonly packages: Pkg[] = [];
  readonly balances = new Map<string, number>();
  readonly receivables: { id: string; branchId: string; collectOn: string | null; open: number }[] = [];
  readonly payables: { invoiceId: string; branchId: string; amount: number; payOn: string; supplierId: string }[] = [];
  stockItems = new Map<string, string>();
  supplierId = "";
  expense = { ops: "", util: "" };
  seq = 0;
  photosLeft = 4;
  readonly count = { visits: 0, bookings: 0, cancelled: 0, noShows: 0, refunds: 0, packagesSold: 0, topUps: 0, expenses: 0, purchaseOrders: 0, complaints: 0, leads: 0, photos: 0 };
  readonly booked = new Set<string>();
  r: () => number;

  constructor(
    readonly ctx: Ctx,
    readonly t: Tenant,
    readonly code: string,
    readonly scale: number,
    seed: number,
  ) {
    this.r = prng(seed);
  }

  // Rooms, depots, stock items, supplier, expense categories and adult patients, read back from the database.
  async load(shifts: Map<string, Shift>, initialStock: Map<string, Map<string, number>>): Promise<void> {
    const q = this.ctx.ownerPool;
    const id = this.t.id;
    const tz = new Map((await q.query<{ id: string; timezone: string }>(`select id, timezone from public.branches where tenant_id = $1`, [id])).rows.map((r) => [r.id, r.timezone]));
    const rooms = (await q.query<{ id: string; branch_id: string }>(`select id, branch_id from public.rooms where tenant_id = $1 and kind = 'treatment' and is_active order by name`, [id])).rows;
    const depots = (
      await q.query<{ id: string; branch_id: string; kind: string; room_id: string | null; is_default: boolean }>(
        `select id, branch_id, kind, room_id, is_default from public.depots where tenant_id = $1 and active order by is_default desc, created_at`,
        [id],
      )
    ).rows;
    const adults = (
      await q.query<{ id: string; branch: string }>(
        `select id, registered_branch_id::text as branch from public.patients where tenant_id = $1 and birth_date <= (current_date - interval '18 years') order by mrn`,
        [id],
      )
    ).rows;
    for (const b of this.t.branches) {
      const shift = shifts.get(b.code);
      if (!shift) continue;
      const apotek = depots.find((d) => d.branch_id === b.id && d.kind !== "ruang");
      if (!apotek) throw new Error(`history: ${this.t.brand} ${b.code} has no depot`);
      const room = depots.find((d) => d.branch_id === b.id && d.kind === "ruang" && d.room_id);
      this.branches.push({
        id: b.id,
        code: b.code,
        tz: tz.get(b.id) ?? "Asia/Jakarta",
        shift,
        rooms: rooms.filter((r) => r.branch_id === b.id).map((r) => r.id),
        depot: apotek.id,
        roomDepot: room ? { depotId: room.id, roomId: room.room_id! } : null,
        patients: adults.filter((p) => p.branch === b.id).map((p) => p.id),
        stock: new Map(initialStock.get(b.code) ?? []),
        lastClosed: null,
      });
    }
    this.stockItems = new Map(
      (
        await q.query<{ id: string; code: string }>(
          `select si.id, ci.code from public.stock_items si join public.catalog_items ci on ci.id = si.catalog_item_id where si.tenant_id = $1`,
          [id],
        )
      ).rows.map((r) => [r.code, r.id]),
    );
    this.supplierId = (await q.query<{ id: string }>(`select id from public.suppliers where tenant_id = $1 order by created_at limit 1`, [id])).rows[0]?.id ?? "";
    const cats = (await q.query<{ id: string; name: string }>(`select id, name from public.expense_categories where tenant_id = $1`, [id])).rows;
    this.expense = { ops: cats.find((c) => /operasional/i.test(c.name))?.id ?? "", util: cats.find((c) => /listrik/i.test(c.name))?.id ?? "" };
  }

  private pick<T>(xs: T[]): T {
    return xs[Math.floor(this.r() * xs.length)];
  }

  // An existing adult patient of the branch, or a new registration while the branch has only a few.
  async anyPatient(b: Br): Promise<string> {
    return b.patients.length >= 6 ? this.pick(b.patients) : this.register(b);
  }

  async register(b: Br): Promise<string> {
    const i = ++this.seq;
    const female = this.r() < 0.8;
    const first = female ? FEMALE[(i * 5 + Number(this.code)) % FEMALE.length] : MALE[(i * 3) % MALE.length];
    const name = `${first} ${LAST[(i * 7 + Number(this.code)) % LAST.length]}`;
    const fields: RegistrationFields = {
      full_name: name,
      birth_date: `${1976 + ((i * 7) % 26)}-${String(1 + ((i * 5) % 12)).padStart(2, "0")}-${String(1 + ((i * 11) % 28)).padStart(2, "0")}`,
      sex: female ? "female" : "male",
      phone: `+62811${this.code}${String(i).padStart(6, "0")}`,
      identity_type: "nik",
      religion: "islam",
      occupation: this.pick(["Karyawan swasta", "Wiraswasta", "Mahasiswa", "Ibu rumah tangga", "Guru", "PNS"]),
      education: "s1",
      marital_status: this.r() < 0.6 ? "kawin" : "belum_kawin",
      address: `Jl. Melati Raya No. ${10 + (i % 90)}, ${b.code}`,
      branch_id: b.id,
      guardian: null,
    } as RegistrationFields;
    const nik = `9999${this.code}${String(i).padStart(10, "0")}`;
    const pid = await this.ctx.as(
      actorOf(this.t, "fo_cashier"),
      async (db) => {
        const sealed = await sealIdentity(db, this.t.id, "nik", nik);
        const reg = await registerPatient(db, fields, { enc: sealed.enc, bidx: sealed.bidx }, "new");
        if (!reg.ok) throw new Error(`history: patient_register refused: ${reg.code}`);
        return reg.patientId;
      },
      { branchId: b.id },
    );
    b.patients.push(pid);
    return pid;
  }

  private tender(pay: Pay, amount: number, patientId: string): Tender[] {
    const n = ++this.seq;
    if (pay === "balance" && (this.balances.get(patientId) ?? 0) >= amount) {
      this.balances.set(patientId, (this.balances.get(patientId) ?? 0) - amount);
      return [{ method: "balance", amount }];
    }
    if (pay === "edc") return [{ method: "edc", amount, details: { card_type: n % 3 ? "debit" : "credit", bank: BANKS[n % 4], trace: String(100000 + n), approval_code: `A${String(n).padStart(5, "0")}` } }];
    if (pay === "transfer") return [{ method: "transfer", amount, details: { bank: BANKS[n % 4], reference: `TRF-${this.code}-${n}` } }];
    if (pay === "qris") return [{ method: "qris_manual", amount, details: { reference: `QR${this.code}${String(n).padStart(8, "0")}` } }];
    return [{ method: "cash", amount, cashTendered: amount }];
  }

  private performer(service: string): Actor {
    const t = this.t;
    if (/^SVC-(LASER|INJ|PEEL|KONSUL)/.test(service)) return actorOf(t, "doctor");
    if (service === "SVC-RF-LIFT") return actorOf(t, "therapist");
    return this.seq % 2 ? actorOf(t, "nurse") : actorOf(t, "therapist");
  }

  // One visit end to end: walk-in or the booking's check-in, intake, exam and signed record, consent, the BC's selection, the
  // bill and payment (or a package session, or part paid and the rest as piutang), consumables, treatment, dispensing, close.
  async serve(b: Br, v: Pick<PlannedVisit, "service" | "product" | "pay" | "outcome" | "survey" | "newPatient"> & { appointmentId?: string; patientId?: string; versionId?: string }, ymd: string, dense: boolean): Promise<void> {
    const { ctx, t } = this;
    const FO = actorOf(t, "fo_cashier");
    const BC = actorOf(t, "bc");
    const PH = actorOf(t, "pharmacist");
    const o = { branchId: b.id };
    let service = t.services.has(v.service) ? v.service : "SVC-FAC-GLOW";
    if (v.versionId) service = [...t.services.entries()].find(([, s]) => s.versionId === v.versionId)?.[0] ?? service;
    let patientId = v.patientId;
    let pkg: Pkg | undefined;
    if (!v.appointmentId && v.pay === "package") {
      pkg = this.packages.find((p) => p.remaining > 0 && t.services.has(p.service));
      if (pkg) {
        patientId = pkg.patientId;
        service = pkg.service;
      }
    }
    if (!patientId) patientId = v.newPatient ? await this.register(b) : await this.anyPatient(b);
    const svc = t.services.get(service)!;
    const visitId = v.appointmentId
      ? (await ctx.as(FO, (db) => checkIn(db, ctx.key(), v.appointmentId!), o)).visitId
      : (await ctx.as(FO, (db) => walkIn(db, ctx.key(), patientId!, b.id), o)).visitId;
    const photo = dense && this.photosLeft > 0 && service.startsWith("SVC-LASER");
    if (photo) {
      this.photosLeft--;
      this.count.photos++;
    }
    const cv = await clinicalVisit(ctx, t, { visitId, patientId, branchId: b.id, versions: [svc.versionId], complaint: COMPLAINTS[service] ?? "Perawatan kulit rutin", assignBc: true, photos: photo ? ["depan"] : undefined });
    const product = v.outcome === "paid" && !pkg && v.product && (b.stock.get(v.product) ?? 0) >= 3 ? t.products.get(v.product) : undefined;
    // Piutang: treated first and billed afterwards. A part-paid issued bill would block the start (treatment_payment_unpaid), and
    // only a delivered remainder converts (receivable_convert); with no selection and no bill yet the start is allowed.
    const postPaid = !pkg && v.outcome === "receivable";
    let invoiceId: string | null = null;
    if (pkg) {
      // A package session: reserved against the package, no selection and no bill (the base seed's package visits).
      await ctx.as(FO, (db) => reserveSession(db, ctx.key(), pkg!.id, visitId, svc.itemId), o);
      pkg.remaining--;
    } else if (!postPaid) {
      const sel = await ctx.as(
        BC,
        (db) =>
          confirmSelection(db, ctx.key(), visitId, {
            items: [{ planItemId: cv.planItemIds[0] }, ...(product ? [{ catalogVersionId: product.versionId, quantity: "1" }] : [])],
            guidingBcId: BC.staffId,
            closingBcId: BC.staffId,
          }),
        o,
      );
      invoiceId = (await ctx.as(FO, (db) => openKasirInvoice(db, ctx.key(), { patientId, visitId }), o)).invoiceId;
      const lines: { itemId: string; quantity: number; selectionItemId?: string }[] = [{ itemId: svc.itemId, quantity: 1 }];
      if (product) {
        const selItem = await ctx.as(
          PH,
          async (db) =>
            (await db.query<{ id: string }>(`select id from selection_items where selection_id = $1 and catalog_version_id = $2 limit 1`, [sel.selectionId, product.versionId])).rows[0].id,
          o,
        );
        lines.push({ itemId: product.itemId, quantity: 1, selectionItemId: selItem });
      }
      await ctx.as(FO, (db) => issueKasirInvoice(db, ctx.key(), invoiceId!, lines), o);
      const due = (await ctx.as(FO, (db) => kasirInvoice(db, invoiceId!), o)).outstanding;
      ctx.tick(60);
      if (due > 0) await ctx.as(FO, (db) => receivePayment(db, ctx.key(), invoiceId!, this.tender(v.pay, due, patientId!)), o);
      await ctx.as(BC, (db) => attributeSale(db, ctx.key(), invoiceId!, { closingBcId: BC.staffId, guidingBcId: BC.staffId }), o);
    }
    // Consumables: a facial in a room with a depot uses one calming mask, requested by the performer and issued by the pharmacist.
    const performer = this.performer(service);
    let roomId = b.rooms[this.seq % Math.max(1, b.rooms.length)];
    let materialRequestId: string | null = null;
    const mask = this.stockItems.get("PRD-MASK-HYD");
    if (service.startsWith("SVC-FAC") && b.roomDepot && mask && (b.stock.get("PRD-MASK-HYD") ?? 0) >= 2) {
      const req = await ctx.as(performer, (db) => requestMaterials(db, ctx.key(), { visitId, roomDepotId: b.roomDepot!.depotId, planItemId: cv.planItemIds[0], lines: [{ itemId: mask, quantity: "1" }] }), o);
      materialRequestId = req.requestId;
      await ctx.as(PH, (db) => issueMaterials(db, ctx.key(), req.requestId, { fromDepotId: b.depot }), o);
      b.stock.set("PRD-MASK-HYD", (b.stock.get("PRD-MASK-HYD") ?? 0) - 1);
      roomId = b.roomDepot.roomId;
    }
    ctx.tick(120);
    const ex = await ctx.as(performer, (db) => startTreatment(db, ctx.key(), visitId, { planItemId: cv.planItemIds[0], performerId: performer.staffId, roomId, identityConfirmed: true, materialRequestId }), o);
    ctx.tick((TREAT_TICK[service] ?? 10) * 60);
    await ctx.as(performer, (db) => finishTreatment(db, ctx.key(), ex.executionId, { outcome: "completed" }), o);
    if (product) {
      const dispId = await ctx.as(PH, async (db) => (await db.query<{ id: string }>(`select id from dispensings where visit_id = $1 limit 1`, [visitId])).rows[0].id, o);
      await ctx.as(PH, (db) => prepareDispensing(db, ctx.key(), dispId, b.depot), o);
      const checks = Object.fromEntries(CHECKS.map((c) => [c, true])) as Record<(typeof CHECKS)[number], boolean>;
      await ctx.as(PH, (db) => handOver(db, ctx.key(), dispId, { checks }), o);
      b.stock.set(v.product!, (b.stock.get(v.product!) ?? 0) - 1);
    }
    if (postPaid) {
      // The bill after the treatment: about half paid now, the delivered rest converted to piutang.
      invoiceId = (await ctx.as(FO, (db) => openKasirInvoice(db, ctx.key(), { patientId, visitId }), o)).invoiceId;
      await ctx.as(FO, (db) => issueKasirInvoice(db, ctx.key(), invoiceId!, [{ itemId: svc.itemId, quantity: 1 }]), o);
      const due = (await ctx.as(FO, (db) => kasirInvoice(db, invoiceId!), o)).outstanding;
      const part = Math.floor(due / 100_000) * 50_000; // half, rounded down to Rp50.000: always less than the bill
      ctx.tick(60);
      if (part > 0) await ctx.as(FO, (db) => receivePayment(db, ctx.key(), invoiceId!, this.tender(v.pay, part, patientId!)), o);
      await ctx.as(BC, (db) => attributeSale(db, ctx.key(), invoiceId!, { closingBcId: BC.staffId, guidingBcId: BC.staffId }), o);
      const rec = await ctx.as(FO, (db) => convertToReceivable(db, ctx.key(), visitId), o);
      // Most piutang is collected within days; some stays open (Piutang aging: every bucket has entries).
      const keep = !dense || this.r() < 0.3;
      this.receivables.push({ id: rec.receivable_id, branchId: b.id, collectOn: keep ? null : addDays(ymd, 3 + Math.floor(this.r() * 8)), open: 0 });
    }
    await ctx.as(FO, (db) => closeVisit(db, ctx.key(), visitId), o);
    const CS = t.actors.central_cs;
    if (v.survey && CS) await ctx.as(CS, (db) => recordSurvey(db, ctx.key(), { visitId, score: this.r() < 0.8 ? 5 : 4 }));
    if (v.outcome === "refund" && invoiceId) {
      // The line as Kasir shows it (invoice_lines itself is readable only by owner, finance and auditor).
      const line = (await ctx.as(FO, (db) => kasirInvoice(db, invoiceId!), o)).lines.find((l) => l.item_id === svc.itemId);
      if (!line) throw new Error(`history: invoice ${invoiceId} has no ${service} line to refund`);
      const amount = roundTo(svc.price / 10, 25_000);
      await ctx.as(FO, (db) => requestRefund(db, ctx.key(), line.id, { amount, destination: "balance", reason: "Kompensasi keluhan waktu tunggu" }), o);
      this.balances.set(patientId, (this.balances.get(patientId) ?? 0) + amount);
      this.count.refunds++;
    }
    b.lastClosed = { visitId, patientId };
    this.count.visits++;
  }

  // A booking for a later day, at the free slot nearest the planned time (rosters decide the slots).
  async bookAhead(b: Br, ymd: string, x: { at: string; daysAhead: number; service: string }): Promise<void> {
    const { ctx, t } = this;
    const FO = actorOf(t, "fo_cashier");
    const svc = t.services.get(x.service) ?? t.services.get("SVC-FAC-GLOW")!;
    const date = addDays(ymd, x.daysAhead);
    const free = await ctx.as(FO, (db) => slots(db, { branchId: b.id, versionId: svc.versionId, date, staffId: null }), { branchId: b.id });
    if (free.length === 0) return;
    const want = toMin(x.at);
    const chosen = free.reduce((best, s) => {
      const m = (d: Date | string) => {
        const local = new Date(new Date(d).getTime() + Number(offsetOf(b.tz).slice(1, 3)) * 3_600_000);
        return local.getUTCHours() * 60 + local.getUTCMinutes();
      };
      return Math.abs(m(s.startsAt) - want) < Math.abs(m(best.startsAt) - want) ? s : best;
    }, free[0]);
    const patientId = this.r() < 0.8 ? await this.anyPatient(b) : await this.register(b);
    const channel = (["whatsapp", "phone", "staff"] as const)[Math.floor(this.r() * 3)];
    const booked = await ctx.as(FO, (db) => book(db, ctx.key(), { branchId: b.id, patientId, versionId: svc.versionId, startsAt: chosen.startsAt, staffId: chosen.staffId, channel, hold: false }), {
      branchId: b.id,
    });
    this.booked.add(booked.appointmentId);
    this.count.bookings++;
  }

  async closeShift(b: Br): Promise<void> {
    const FO = actorOf(this.t, "fo_cashier");
    const o = { branchId: b.id };
    const mine = await this.ctx.as(FO, (db) => myShift(db, b.id), o);
    if (!mine || mine.state !== "open") return;
    const detail = await this.ctx.as(FO, (db) => getShift(db, mine.id), o);
    const cash = detail.expected.find((l) => l.method === "cash")?.expected ?? 0;
    await this.ctx.as(FO, (db) => submitShiftCount(db, this.ctx.key(), mine.id, { countedCash: cash }), o);
  }

  async weeklyPurchase(b: Br, ymd: string): Promise<void> {
    if (!this.supplierId) return;
    const { ctx, t } = this;
    const PUR = t.actors.purchasing ?? actorOf(t, "owner");
    const PH = actorOf(t, "pharmacist");
    const lines = Object.entries(RESTOCK)
      .filter(([code]) => this.stockItems.has(code) && (code !== "PRD-MASK-HYD" || b.roomDepot))
      .map(([code, n]) => ({ code, itemId: this.stockItems.get(code)!, quantity: String(Math.max(2, Math.round(n * Math.max(this.scale, 0.5)))), unitPrice: UNIT_COST[code] }));
    if (lines.length === 0) return;
    const po = await ctx.as(PUR, (db) => savePurchaseOrder(db, ctx.key(), null, { supplierId: this.supplierId, branchId: b.id, expectedDate: ymd, note: `Restock mingguan ${b.code}`, lines: lines.map(({ itemId, quantity, unitPrice }) => ({ itemId, quantity, unitPrice })) }));
    await ctx.as(PUR, (db) => sendPurchaseOrder(db, ctx.key(), po.poId));
    ctx.tick(1800);
    const n = ++this.seq;
    const gr = await ctx.as(
      PH,
      (db) =>
        receiveGoods(db, ctx.key(), b.id, {
          supplierId: this.supplierId,
          poId: po.poId,
          deliveryNote: `SJ-${this.code}-${n}`,
          lines: lines.map((l) => ({ itemId: l.itemId, batchNo: `${l.code.slice(4)}-${ymd.replace(/-/g, "")}-${b.code}`, expiry: addDays(ymd, 365), quantity: l.quantity, unitCost: l.unitPrice })),
        }),
      { branchId: b.id },
    );
    for (const l of lines) b.stock.set(l.code, (b.stock.get(l.code) ?? 0) + Number(l.quantity));
    // One receipt row per received line; each invoice line defaults to its received value.
    const receiptIds = await ctx.as(PUR, async (db) =>
      (await db.query<{ id: string }>(`select id from supplier_receipts where source_kind = 'goods_receipt' and source_id = $1 order by id`, [gr.receiptId])).rows.map((r) => r.id),
    );
    if (receiptIds.length !== lines.length) throw new Error(`history: goods receipt ${gr.receiptId} has ${receiptIds.length} receipt rows for ${lines.length} lines`);
    const amount = lines.reduce((s, l) => s + Number(l.quantity) * l.unitPrice, 0);
    const inv = await ctx.as(PUR, (db) =>
      recordInvoice(db, ctx.key(), b.id, { supplierId: this.supplierId, number: `INV-SUP-${this.code}-${n}`, invoiceDate: ymd, dueDate: addDays(ymd, 30), lines: receiptIds.map((receiptId) => ({ receiptId })) }),
    );
    this.payables.push({ invoiceId: inv.invoiceId, branchId: b.id, amount, payOn: addDays(ymd, 14), supplierId: this.supplierId });
    this.count.purchaseOrders++;
  }

  async payPayables(ymd: string): Promise<void> {
    const FIN = this.t.actors.finance;
    if (!FIN) return;
    for (const p of this.payables.filter((x) => x.payOn === ymd)) {
      await this.ctx.as(FIN, (db) => recordPayment(db, this.ctx.key(), p.branchId, { supplierId: p.supplierId, amount: p.amount, method: "bank_transfer", paidOn: ymd, allocations: [{ invoiceId: p.invoiceId }] }));
    }
  }

  async collectDue(ymd: string): Promise<void> {
    const FO = actorOf(this.t, "fo_cashier");
    for (const rcv of this.receivables.filter((x) => x.collectOn === ymd)) {
      const open = (await this.ctx.ownerPool.query<{ n: number }>(`select (amount - collected_amount - written_off_amount)::int as n from public.receivables where id = $1`, [rcv.id])).rows[0].n;
      if (open <= 0) continue;
      await this.ctx.as(FO, (db) => collectReceivable(db, this.ctx.key(), rcv.id, { method: "cash", amount: open, cashTendered: open }), { branchId: rcv.branchId });
      rcv.collectOn = null;
      rcv.open = -1;
    }
  }

  // The day's steps of this clinic, at their planned local times.
  steps(day: PlanDay, plan: Map<string, PlanDay["branches"][number]>, due: Map<string, { id: string; patientId: string; versionId: string; startsAt: Date }[]>, cutoff: Date | null): Step[] {
    const out: Step[] = [];
    const add = (when: Date, order: number, run: () => Promise<void>) => {
      if (!cutoff || when < cutoff) out.push({ at: when, order, run });
    };
    for (const b of this.branches) {
      const bd = plan.get(b.code);
      if (!bd) continue;
      for (const v of bd.visits) add(at(day.ymd, v.at, b.tz), 2, () => this.serve(b, v, day.ymd, day.dense));
      for (const x of bd.bookAhead) add(at(day.ymd, x.at, b.tz), 3, () => this.bookAhead(b, day.ymd, x));
      for (const [i, ap] of (due.get(b.id) ?? []).entries()) {
        const mine = this.booked.has(ap.id);
        const n = i + Number(day.ymd.slice(8));
        if (mine && n % bd.cancelEvery === 4) {
          add(at(day.ymd, b.shift.opens, b.tz), 1, async () => {
            await this.ctx.as(actorOf(this.t, "fo_cashier"), (db) => cancelAppointment(db, this.ctx.key(), ap.id, "Pasien berhalangan hadir"), { branchId: b.id });
            this.count.cancelled++;
          });
        } else if (mine && n % bd.noShowEvery === 7) {
          add(new Date(ap.startsAt.getTime() + 45 * 60_000), 4, async () => {
            await this.ctx.as(actorOf(this.t, "fo_cashier"), (db) => markNoShow(db, this.ctx.key(), ap.id), { branchId: b.id });
            this.count.noShows++;
          });
        } else {
          const pay: Pay = (["cash", "qris", "edc", "transfer"] as const)[n % 4];
          add(ap.startsAt, 2, () =>
            this.serve(b, { service: "", versionId: ap.versionId, product: null, pay, outcome: "paid", survey: n % 3 === 0, newPatient: false, appointmentId: ap.id, patientId: ap.patientId }, day.ymd, day.dense),
          );
        }
      }
      const FO = actorOf(this.t, "fo_cashier");
      if (bd.packageSale && this.t.packages.has(bd.packageSale.pkg)) {
        const pk = bd.packageSale.pkg;
        add(at(day.ymd, bd.packageSale.at, b.tz), 3, async () => {
          const entry = this.t.packages.get(pk)!;
          const patientId = await this.anyPatient(b);
          const inv = await this.ctx.as(FO, (db) => openKasirInvoice(db, this.ctx.key(), { patientId }), { branchId: b.id });
          await this.ctx.as(FO, (db) => issueKasirInvoice(db, this.ctx.key(), inv.invoiceId, [{ itemId: entry.itemId, quantity: 1 }]), { branchId: b.id });
          const due2 = (await this.ctx.as(FO, (db) => kasirInvoice(db, inv.invoiceId), { branchId: b.id })).outstanding;
          await this.ctx.as(FO, (db) => receivePayment(db, this.ctx.key(), inv.invoiceId, this.tender(this.r() < 0.5 ? "transfer" : "edc", due2, patientId)), { branchId: b.id });
          const id = (await this.ctx.ownerPool.query<{ id: string }>(`select id from public.packages where invoice_id = $1`, [inv.invoiceId])).rows[0].id;
          const service = pk === "PKG-LASER-3" ? "SVC-LASER-PICO" : pk === "PKG-PEEL-4" ? "SVC-PEEL-BRIGHT" : "SVC-FAC-GLOW";
          this.packages.push({ id, patientId, service, remaining: pk === "PKG-LASER-3" ? 3 : pk === "PKG-PEEL-4" ? 4 : 5 });
          this.count.packagesSold++;
        });
      }
      if (bd.topUp) {
        const amount = bd.topUp.amount;
        add(at(day.ymd, bd.topUp.at, b.tz), 3, async () => {
          const patientId = await this.anyPatient(b);
          await this.ctx.as(FO, (db) => topUpBalance(db, this.ctx.key(), patientId, b.id, { method: "transfer", amount, details: { bank: "BCA", reference: `TOPUP-${this.code}-${++this.seq}` } }), { branchId: b.id });
          this.balances.set(patientId, (this.balances.get(patientId) ?? 0) + amount);
          this.count.topUps++;
        });
      }
      const FIN = this.t.actors.finance;
      if (bd.expense && FIN && this.expense.ops) {
        const e = bd.expense;
        add(at(day.ymd, e.at, b.tz), 3, async () => {
          await this.ctx.as(FIN, (db) =>
            recordExpense(db, this.ctx.key(), b.id, { categoryId: e.category === "util" ? this.expense.util || this.expense.ops : this.expense.ops, businessDate: day.ymd, amount: e.amount, funding: "bank", description: `${e.description} ${b.code}` }),
          );
          this.count.expenses++;
        });
      }
      if (dow(day.ymd) === 1) add(at(day.ymd, bd.purchase?.at ?? b.shift.opens, b.tz), 3, () => this.weeklyPurchase(b, day.ymd));
      if (bd.complaint) {
        add(at(day.ymd, bd.complaint.at, b.tz), 5, async () => {
          if (!b.lastClosed) return;
          const last = b.lastClosed;
          await this.ctx.as(
            FO,
            (db) =>
              flagComplaint(db, this.ctx.key(), { patientId: last.patientId, kind: "layanan", source: "staff_flag", category: "waktu_tunggu", visitId: last.visitId, summary: "Pasien menunggu lebih lama dari jadwal" }),
            { branchId: b.id },
          );
          this.count.complaints++;
        });
      }
      if (!cutoff) add(at(day.ymd, bd.close, b.tz), 9, () => this.closeShift(b)); // today's shifts stay open for the counter
    }
    return out;
  }
}

// The day's due bookings per branch (booked or confirmed, local date = the day), in start order.
async function dueBookings(c: Clinic, ymd: string) {
  const out = new Map<string, { id: string; patientId: string; versionId: string; startsAt: Date }[]>();
  for (const b of c.branches) {
    const rows = (
      await c.ctx.ownerPool.query<{ id: string; patient_id: string; catalog_version_id: string; starts_at: Date }>(
        `select id, patient_id, catalog_version_id, starts_at from public.appointments
          where tenant_id = $1 and branch_id = $2 and state in ('booked', 'confirmed') and (starts_at at time zone $3)::date = $4::date order by starts_at`,
        [c.t.id, b.id, b.tz, ymd],
      )
    ).rows;
    out.set(b.id, rows.map((r) => ({ id: r.id, patientId: r.patient_id, versionId: r.catalog_version_id, startsAt: r.starts_at })));
  }
  return out;
}

// The base seed's own day left two visits open (Antrean Dokter, Ruang Saya): finished on that day.
async function finishBaseVisits(c: Clinic): Promise<void> {
  const { ctx, t } = c;
  const b = c.branches[0];
  const o = { branchId: b.id };
  const open = (
    await ctx.ownerPool.query<{ id: string; patient_id: string }>(`select id, patient_id from public.visits where tenant_id = $1 and closed_at is null order by checked_in_at`, [t.id])
  ).rows;
  const FO = actorOf(t, "fo_cashier");
  const NUR = actorOf(t, "nurse");
  const PH = actorOf(t, "pharmacist");
  for (const v of open) {
    const exec = (await ctx.ownerPool.query<{ id: string }>(`select id from public.examinations where visit_id = $1 limit 1`, [v.id])).rows[0];
    if (!exec) {
      // Antrean Dokter: the doctor's exam and plan, the bill, the treatment.
      const glow = t.services.get("SVC-FAC-GLOW")!;
      const BC = actorOf(t, "bc");
      const cv = await clinicalVisit(ctx, t, { visitId: v.id, patientId: v.patient_id, branchId: b.id, versions: [glow.versionId], complaint: "", assignBc: true, intakeSent: true });
      await ctx.as(BC, (db) => confirmSelection(db, ctx.key(), v.id, { items: [{ planItemId: cv.planItemIds[0] }], guidingBcId: BC.staffId, closingBcId: BC.staffId }), o);
      const inv = await ctx.as(FO, (db) => openKasirInvoice(db, ctx.key(), { patientId: v.patient_id, visitId: v.id }), o);
      await ctx.as(FO, (db) => issueKasirInvoice(db, ctx.key(), inv.invoiceId, [{ itemId: glow.itemId, quantity: 1 }]), o);
      const due = (await ctx.as(FO, (db) => kasirInvoice(db, inv.invoiceId), o)).outstanding;
      await ctx.as(FO, (db) => receivePayment(db, ctx.key(), inv.invoiceId, [{ method: "cash", amount: due, cashTendered: due }]), o);
      const ex = await ctx.as(NUR, (db) => startTreatment(db, ctx.key(), v.id, { planItemId: cv.planItemIds[0], performerId: NUR.staffId, roomId: b.rooms[0], identityConfirmed: true }), o);
      ctx.tick(600);
      await ctx.as(NUR, (db) => finishTreatment(db, ctx.key(), ex.executionId, { outcome: "completed" }), o);
    } else {
      // Ruang Saya: paid and consented; the treatment, then the product handed over.
      const item = (
        await ctx.ownerPool.query<{ id: string }>(
          `select pi.id from public.plan_items pi join public.examinations e on e.id = pi.examination_id where e.visit_id = $1 order by pi.id limit 1`,
          [v.id],
        )
      ).rows[0];
      const ex = await ctx.as(NUR, (db) => startTreatment(db, ctx.key(), v.id, { planItemId: item.id, performerId: NUR.staffId, roomId: b.rooms[0], identityConfirmed: true }), o);
      ctx.tick(600);
      await ctx.as(NUR, (db) => finishTreatment(db, ctx.key(), ex.executionId, { outcome: "completed" }), o);
      const disp = (await ctx.ownerPool.query<{ id: string }>(`select id from public.dispensings where visit_id = $1 limit 1`, [v.id])).rows[0];
      if (disp) {
        await ctx.as(PH, (db) => prepareDispensing(db, ctx.key(), disp.id, b.depot), o);
        const checks = Object.fromEntries(CHECKS.map((x) => [x, true])) as Record<(typeof CHECKS)[number], boolean>;
        await ctx.as(PH, (db) => handOver(db, ctx.key(), disp.id, { checks }), o);
      }
    }
    await ctx.as(FO, (db) => closeVisit(db, ctx.key(), v.id), o);
    c.count.visits++;
  }
}

export async function runHistory(ctx: Ctx, applicationIp: { next: number }): Promise<HistorySummary> {
  const clock = ctx.clock;
  if (!clock) throw new Error("history: the demo clock is required");
  const started = clock.realNow().getTime();
  const realNow = clock.realNow();
  const today = ymdIn(realNow);
  const start = ymdIn(new Date()); // the base seed's day (the clock still stands there)
  const cutoff = new Date(realNow.getTime() - 20 * 60_000);
  const denseFrom = addDays(today, -56);
  const executor = ctx.executorPool;
  if (!executor) throw new Error("history: the executor login is required (EXECUTOR_DATABASE_URL)");
  // The vendor's other logins exist from the first day (the vendor finance login asks for the fee change).
  await ensureVendorLogins(ctx);
  await openBillingGates(ctx.ownerPool);
  const billing = new DemoBilling(ctx.ownerPool, ctx.appPool, ctx.vendorPool, executor, ctx.key);
  const mainOwner = actorOf(ctx.main, "owner");
  billing.add({ id: ctx.main.id, ownerAccountId: mainOwner.accountId, ownerName: mainOwner.displayName, ownerEmail: mainOwner.email });

  const main = new Clinic(ctx, ctx.main, "11", 1, 104);
  const mainShifts = new Map<string, Shift>([
    ["KMG", { branch: "KMG", opens: "08:00", closes: "14:30" }],
    ["MNT", { branch: "MNT", opens: "15:00", closes: "20:30" }],
  ]);
  await main.load(mainShifts, new Map([
    ["KMG", new Map([["PRD-SUN-50", 30], ["PRD-SERUM-C", 20], ["PRD-WASH-G", 0], ["PRD-MASK-HYD", 6]])],
    ["MNT", new Map([["PRD-SUN-50", 6]])],
  ]));
  const clinics: { c: Clinic; plan: PlanDay[]; windows?: RosterWindow[] }[] = [
    { c: main, plan: planHistory({ start, end: today, denseFrom, shifts: [...mainShifts.values()], seed: 104 }) },
  ];
  const prepared = new Map<string, PreparedBrand>();
  const brandDays = BRANDS.map((s) => ({ s, prep: addDays(today, -s.goLiveDaysAgo - 7), live: addDays(today, -s.goLiveDaysAgo), demo: addDays(today, -s.goLiveDaysAgo - 12) }));

  let days = 0;
  for (let ymd = start; ymd <= today; ymd = addDays(ymd, 1)) {
    days++;
    const isToday = ymd === today;
    clock.advanceTo(at(ymd, "08:00", "Asia/Jakarta"));
    // Morning: the billing jobs (issue on the 1st and on go-live days; reminders), the commission batch of a new month, rosters.
    await billing.daily();
    if (ymd.endsWith("-01")) await ctx.as(actorOf(ctx.main, "finance"), (db) => openBatch(db, ctx.key(), ymd.slice(0, 7)));
    for (const { c, windows } of clinics) {
      if (dow(ymd) === 1 || ymd === start) await rosterWeeks(ctx, c.t, ymd, [0, 7], windows);
      await c.payPayables(ymd);
      await c.collectDue(ymd);
    }
    if (ymd === start) await finishBaseVisits(main);
    // The brands: a demo request, Tenant Baru through readiness a week before go-live, go-live.
    clock.advanceTo(at(ymd, "09:00", "Asia/Jakarta"));
    for (const bd of brandDays) {
      if (ymd === bd.demo) await requestDemo(ctx, bd.s, applicationIp.next++);
      if (ymd === bd.prep) prepared.set(bd.s.brand, await prepareBrand(ctx, bd.s, ymd));
      if (ymd === bd.live) {
        const p = prepared.get(bd.s.brand)!;
        await goLiveBrand(ctx, p, ymd);
        const OWN = actorOf(p.tenant, "owner");
        billing.add({
          id: p.tenant.id,
          ownerAccountId: OWN.accountId,
          ownerName: OWN.displayName,
          ownerEmail: OWN.email,
          unpaidIssueDate: bd.s.payLate ? lateInvoiceIssueDate(ymd, today) : null,
        });
        await billing.daily();
        const c = new Clinic(ctx, p.tenant, bd.s.patientCode, 0.4, 200 + BRANDS.indexOf(bd.s));
        const shifts = new Map(bd.s.branches.map((b) => [b.code, { branch: b.code, opens: b.starts, closes: b.ends }]));
        await c.load(shifts, new Map(bd.s.branches.map((b) => [b.code, new Map([["PRD-SUN-50", 12], ["PRD-SERUM-C", 12], ["PRD-WASH-G", 12], ["PRD-MASK-HYD", 30]])])));
        await rosterWeeks(ctx, p.tenant, ymd, [0, 7], p.windows);
        clinics.push({
          c,
          windows: p.windows,
          plan: planHistory({ start: ymd, end: today, denseFrom: ymd, shifts: [...shifts.values()], seed: 300 + BRANDS.indexOf(bd.s), scale: 0.4, services: [...p.tenant.services.keys()] }),
        });
      }
      if (bd.s.feeChange && ymd === addDays(bd.live, 3)) {
        const p = prepared.get(bd.s.brand)!;
        const next = new Date(`${ymd.slice(0, 7)}-01T00:00:00Z`);
        next.setUTCMonth(next.getUTCMonth() + 1);
        await billing.changeFee(await ctx.vendor("vendor_finance"), await ctx.vendor("platform_owner"), p.tenant.id, bd.s.feeChange.amount, next.toISOString().slice(0, 7), bd.s.feeChange.reason);
      }
    }
    // Owners pay their open server invoices three days after issue (the late payer leaves one unpaid).
    clock.advanceTo(at(ymd, "10:00", "Asia/Jakarta"));
    await billing.payDue(ymd, 3, (s) => ctx.tick(s));

    // The day's clinic steps, all tenants together in time order.
    const steps: Step[] = [];
    for (const { c, plan } of clinics) {
      const day = plan.find((d) => d.ymd === ymd);
      if (!day) continue;
      const byBranch = new Map(day.branches.map((b) => [b.branch, b]));
      steps.push(...c.steps(day, byBranch, await dueBookings(c, ymd), isToday ? cutoff : null));
      if (c === main && day.leads > 0) {
        const CS = actorOf(c.t, "central_cs");
        for (let i = 0; i < day.leads; i++) {
          steps.push({
            at: at(ymd, `${String(10 + i * 3).padStart(2, "0")}:15`, "Asia/Jakarta"),
            order: 6,
            run: async () => {
              const n = ++c.count.leads;
              const lead = await ctx.as(CS, (db) =>
                createLead(db, ctx.key(), { source: LEAD_SOURCES[n % LEAD_SOURCES.length], branchId: c.branches[n % c.branches.length].id, contactName: `Calon Pasien ${FEMALE[n % FEMALE.length]}`, contactPhone: `+628119${String(n).padStart(7, "0")}` }),
              );
              if (n % 2 === 0) await ctx.as(CS, (db) => setLeadStage(db, ctx.key(), lead.leadId, { to: "contacted" }));
            },
          });
        }
      }
    }
    steps.sort((a, b) => a.at.getTime() - b.at.getTime() || a.order - b.order);
    for (const s of steps) {
      if (isToday && s.at >= cutoff) break;
      clock.advanceTo(s.at);
      await s.run();
    }
    await drainLedger(ctx);
    if (days % 7 === 0) ctx.log(`history: ${ymd} (${main.count.visits} visits so far)`);
  }
  const all = clinics.map((x) => x.c);
  const sum = (k: keyof Clinic["count"]) => all.reduce((s, c) => s + c.count[k], 0);
  const receivablesOpen = (
    await ctx.ownerPool.query<{ n: number }>(`select count(*)::int as n from public.receivables where state = 'open'`)
  ).rows[0].n;
  return {
    from: start,
    to: today,
    days,
    visits: sum("visits"),
    bookings: sum("bookings"),
    cancelled: sum("cancelled"),
    noShows: sum("noShows"),
    receivablesOpen,
    refunds: sum("refunds"),
    packagesSold: sum("packagesSold"),
    topUps: sum("topUps"),
    expenses: sum("expenses"),
    purchaseOrders: sum("purchaseOrders"),
    complaints: sum("complaints"),
    leads: sum("leads"),
    photos: sum("photos"),
    brands: BRANDS.map((b) => b.brand),
    billing: await billing.finish(),
    seconds: Math.round((clock.realNow().getTime() - started) / 1000),
  };
}

