// Serahkan Semua: one handover for all ready medicines of one patient in one transaction, with checks per medicine,
// rollback on a single failure, idempotent replay, patient/role/branch guards, and pure waitsFor classification.
import { createElement as h, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renderedContext } from "../../src/modules/org/context/context";
import { resolveContext } from "../../src/modules/org/identity";
import { CHECKS, type DispensingDetail, getDispensing, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { BLOCKER_LABEL, STATE_LABEL } from "../../src/app/(app)/apotek/labels";
import { RX_REASON } from "../../src/app/(app)/apotek/rx-reasons";
import { byLockOrder, endsBeforeUsed, samePatient, waitsFor } from "../../src/app/(app)/apotek/together";
import { goodsWorld, type GoodsWorld, holdBatch, type Item, key, type Person } from "../support/goods-world";
import { labelled } from "../support/hand-over";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

const { handOverTogetherAction } = await import("../../src/app/(app)/apotek/actions");
const { default: SemuaPage } = await import("../../src/app/(app)/apotek/serahkan/[id]/semua/page");
const { default: DetailPage } = await import("../../src/app/(app)/apotek/serahkan/[id]/page");
const draw = async (node: ReactNode) => {
  const s = await renderToReadableStream(node, { progressiveChunkSize: 1e9 });
  await s.allReady;
  return (await new Response(s).text()).replaceAll("<!-- -->", "");
};

describe("waitsFor and samePatient (pure)", () => {
  const base: DispensingDetail = {
    id: "d1",
    state: "prepared",
    queued_at: "2026-12-28T01:00:00Z",
    prepared_at: "2026-12-28T01:05:00Z",
    handed_at: null,
    source: "prescription",
    has_visit: true,
    patient: { visit_id: "v1", patient_id: "p1", name: "Rina", mrn: "RM-1", checked_in_at: "2026-12-28T01:00:00Z", payment: "done" },
    item: { stock_item_id: "s1", name: "Krim Malam", code: "KM-1", unit: "tube" },
    quantity: 1,
    external_use: false,
    use_open: false,
    declined: null,
    release: null,
    group: "prescription",
    supply_days: 14,
    part: 1,
    days_needed: false,
    checks_needed: [...CHECKS],
    compounded: false,
    blocker: null,
    depot: null,
    label: { kind: "internal", print_count: 1, last_printed_at: "2026-12-28T01:06:00Z" },
    suggestion: [],
    batches: [],
    birth_date: "1990-01-01",
    cautions: [],
    allergy_history: "asked",
    class: null,
    sipa: null,
    sipa_stops: false,
    receiver: null,
    parcel: null,
    prescription: null,
    compounding: null,
    compounding_old: false,
    splits: [],
    checks: null,
    exception_note: null,
    cancel_reason: null,
    handed_by: null,
  };

  it("returns null when ready and names each blocking reason in order", () => {
    expect(waitsFor(base)).toBeNull();
    expect(waitsFor({ ...base, state: "queued" })).toBe(STATE_LABEL.queued);
    expect(waitsFor({ ...base, blocker: "payment_unpaid" })).toBe(BLOCKER_LABEL.payment_unpaid);
    expect(waitsFor({ ...base, use_open: true })).toBe("Belum dijawab: dioles atau diminum?");
    expect(waitsFor({ ...base, days_needed: true })).toBe(RX_REASON.days_missing);
    expect(waitsFor({ ...base, sipa: "own", sipa_stops: true })).toBe(RX_REASON.sipa_missing);
    expect(waitsFor({ ...base, sipa: "branch", sipa_stops: true })).toBe(RX_REASON.no_pharmacist_here);
    expect(waitsFor({ ...base, sipa: "own", sipa_stops: false })).toBeNull();
    expect(waitsFor({ ...base, label: null })).toBe("Etiket belum dicetak");
    expect(waitsFor({ ...base, label: null, checks_needed: ["identity", "allergy", "label", "counselling"], external_use: true })).toBe("Etiket belum dicetak");
    expect(waitsFor({ ...base, label: null, checks_needed: ["identity", "allergy", "label", "counselling"], external_use: false })).toBeNull();
    expect(waitsFor({ ...base, external_use: true, label: { kind: "internal", print_count: 1, last_printed_at: "2026-12-28T01:06:00Z" } })).toBe("Etiket perlu dicetak ulang");
    expect(waitsFor({ ...base, external_use: false, label: { kind: "external_use", print_count: 1, last_printed_at: "2026-12-28T01:06:00Z" } })).toBe("Etiket perlu dicetak ulang");
  });

  it("warns when a cosmetic's batch ends before it is used up; a medicine is held by the database instead", () => {
    const d = { group: "cosmetic" as const, supply_days: 30, suggestion: [{ batch_id: "b", batch_no: "B", expiry: "2027-01-20", quantity: 1 }] };
    expect(endsBeforeUsed(d, "2026-12-30")).toBe(true);
    expect(endsBeforeUsed(d, "2026-12-21")).toBe(false);
    expect(endsBeforeUsed({ ...d, supply_days: null }, "2026-12-30")).toBe(false);
    expect(endsBeforeUsed({ ...d, group: "prescription" }, "2026-12-30")).toBe(false);
  });

  it("matches rows of one patient and keeps anonymous counter sales apart", () => {
    const known = samePatient({ patient: { ...base.patient, patient_id: "p1", visit_id: "v1" } });
    expect(known({ patient: { ...base.patient, patient_id: "p1", visit_id: "v2" } })).toBe(true);
    expect(known({ patient: { ...base.patient, patient_id: "p2", visit_id: "v1" } })).toBe(false);
    const anon = samePatient({ patient: { ...base.patient, patient_id: null, visit_id: "line-1" } });
    expect(anon({ patient: { ...base.patient, patient_id: null, visit_id: "line-1" } })).toBe(true);
    expect(anon({ patient: { ...base.patient, patient_id: null, visit_id: "line-2" } })).toBe(false);
    expect(anon({ patient: { ...base.patient, patient_id: "p1", visit_id: "line-1" } })).toBe(false);
  });
});

describe("handOverTogetherAction (real database)", () => {
  let w: GoodsWorld;
  let items: Item[];
  let batches: string[];

  beforeAll(async () => {
    w = await goodsWorld("PT Serah Semua");
    io.pool = w.app;
    items = [];
    batches = [];
    for (const code of ["HT-1", "HT-2", "HT-3"]) {
      const it1 = await w.item("product", code);
      const { batchId } = await w.stock(it1, "20");
      items.push(it1);
      batches.push(batchId);
    }
  }, 300_000);
  afterAll(() => w?.close());

  async function ready(it1: Item, patient = w.patients[0], label = true): Promise<DispensingDetail> {
    const bill = await w.sell(it1, 1, patient);
    await w.pay(bill);
    const id = (await w.h.admin.query(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [bill.invoiceId])).rows[0].id as string;
    await w.as(w.PH, (db) => prepareDispensing(db, key(), id));
    if (label) await w.as(w.PH, (db) => labelled(db, id));
    return w.as(w.PH, (db) => getDispensing(db, id));
  }

  async function post(p: Person, ds: DispensingDetail[], opts: { key?: string; receiver?: { relation: string; name: string; reference?: string }; untick?: { id: string; check: string } } = {}) {
    const context = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
    io.rc = { kind: "ok", active: { context } };
    const c = renderedContext(context);
    const f = new FormData();
    f.append("ctx_t", c.t);
    f.append("ctx_r", c.r);
    f.append("ctx_b", c.b);
    f.append("key", opts.key ?? key());
    for (const d of ds) {
      f.append("dispensing", d.id);
      f.append(`asked:${d.id}`, d.checks_needed.join(" "));
      for (const ch of d.checks_needed) {
        if (opts.untick && opts.untick.id === d.id && opts.untick.check === ch) continue;
        f.append(`c:${d.id}:${ch}`, "on");
      }
    }
    if (opts.receiver) {
      f.append("relation", opts.receiver.relation);
      f.append("receiver", opts.receiver.name);
      if (opts.receiver.reference) f.append("reference", opts.receiver.reference);
    }
    return handOverTogetherAction({ n: 2 }, f);
  }

  const stockOf = async (batchId: string) => Number((await w.h.admin.query(`select quantity q from stock_batches where id = $1`, [batchId])).rows[0].q);

  it("hands over three prepared items of one patient in one press with the same receiver and per-item checks, and replays idempotently", async () => {
    const ds = [await ready(items[0]), await ready(items[1]), await ready(items[2])];
    const before = await Promise.all(batches.map(stockOf));
    const k = key();
    const res = await post(w.PH, ds, { key: k, receiver: { relation: "pasangan", name: "Budi Pasangan" } });
    expect(res.error).toBeUndefined();
    expect(res.ok).toMatch(/^Diserahkan kepada pasien: /);
    for (const it1 of items) expect(res.ok).toContain(it1.name);
    for (const d of ds) {
      const got = await w.as(w.PH, (db) => getDispensing(db, d.id));
      expect(got.state).toBe("handed");
      expect(got.receiver).toEqual({ name: "Budi Pasangan", relation: "pasangan", reference: null });
      expect(got.checks).toMatchObject(Object.fromEntries(d.checks_needed.map((c) => [c, true])));
    }
    const after = await Promise.all(batches.map(stockOf));
    expect(after).toEqual(before.map((q) => q - 1));

    // Replaying the same key writes nothing twice and leaves stock unchanged.
    const replay = await post(w.PH, ds, { key: k, receiver: { relation: "pasangan", name: "Budi Pasangan" } });
    expect(replay.ok).toBe(res.ok);
    expect(await Promise.all(batches.map(stockOf))).toEqual(after);
  });

  it("refuses a missing tick before the database, another patient's item, non-pharmacist roles, another branch and another clinic", async () => {
    const d1 = await ready(items[0], w.patients[1]);
    const d2 = await ready(items[1], w.patients[1]);
    const dOther = await ready(items[2], w.patients[2]);
    const before = await Promise.all(batches.map(stockOf));

    // Missing tick on the second item: refused before DB, keeps n = 2.
    expect(await post(w.PH, [d1, d2], { untick: { id: d2.id, check: d2.checks_needed[0] } }))
      .toEqual({ error: "Centang semua cek pada barang yang diserahkan.", n: 2 });

    // Item of another patient in the same post: refused, nothing handed over.
    const cross = await post(w.PH, [d1, dOther]);
    expect(cross.error).toBeTruthy();

    // Wrong role (nurse, fo_cashier), pharmacist of another branch, pharmacist of another clinic.
    for (const who of [w.NUR, w.FO, w.PH2, w.other.PH]) {
      const r = await post(who, [d1, d2]);
      expect(r.error, who.role).toBeTruthy();
    }

    for (const d of [d1, d2, dOther]) expect((await w.as(w.PH, (db) => getDispensing(db, d.id))).state).toBe("prepared");
    expect(await Promise.all(batches.map(stockOf))).toEqual(before);
  });

  it("a shortened list of checks is refused by the database and hands over nothing; two pharmacists at once hand over once", async () => {
    const ds = [await ready(items[0], w.patients[2]), await ready(items[1], w.patients[2])];
    const before = await Promise.all(batches.map(stockOf));
    const last = [...ds].sort(byLockOrder)[1].id;
    const short = ds.map((d) => (d.id === last ? { ...d, checks_needed: d.checks_needed.slice(0, 1) } : d));
    expect((await post(w.PH, short)).error).toMatch(/^Belum ada yang diserahkan\. /);
    for (const d of ds) expect((await w.as(w.PH, (db) => getDispensing(db, d.id))).state).toBe("prepared");
    expect(await Promise.all(batches.map(stockOf))).toEqual(before);

    const second = await w.person(w, "pharmacist");
    const both = await Promise.all([post(w.PH, ds), post(second, [...ds].reverse())]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.filter((r) => r.error)).toHaveLength(1);
    expect(await Promise.all(batches.map(stockOf))).toEqual([before[0] - 1, before[1] - 1, before[2]]);
  });

  it("rolls back all items and names the culprit when the second item's batch is held after the form was loaded", async () => {
    const ds = [await ready(items[0], w.patients[1]), await ready(items[1], w.patients[1]), await ready(items[2], w.patients[1])];
    const ordered = [...ds].sort(byLockOrder);
    const second = ordered[1];
    const secondBatch = batches[items.findIndex((x) => x.id === second.item.stock_item_id)];
    const before = await Promise.all(batches.map(stockOf));

    await w.as(w.PH, (db) => holdBatch(db, key(), secondBatch, "quarantined", "Kemasan rusak saat akan diserahkan"));
    const res = await post(w.PH, ds);
    expect(res.error).toMatch(new RegExp(`^Belum ada yang diserahkan\\. ${second.item.name}: `));
    for (const d of ds) {
      expect((await w.as(w.PH, (db) => getDispensing(db, d.id))).state).toBe("prepared");
    }
    expect(await Promise.all(batches.map(stockOf))).toEqual(before);
  });

  it("the page: what waits for its label stands apart and is not counted as ready; after the hand-over the page still answers and leads on", async () => {
    const sari = await w.patient(w, "Sari Halaman");
    const [a, b] = [await ready(items[0], sari), await ready(items[2], sari)];
    const open = await ready(items[0], sari, false);
    io.rc = { kind: "ok", active: { context: await resolveContext(w.app, w.PH.acc, { tenantId: w.PH.tenantId, actingRole: "pharmacist", activeBranchId: w.PH.branch }) } };
    const semua = () => draw(h(SemuaPage, { params: Promise.resolve({ id: a.id }) }));
    expect(await draw(h(DetailPage, { params: Promise.resolve({ id: a.id }) }))).toContain("Serahkan Semua yang Siap (2)");
    expect(await draw(h(DetailPage, { params: Promise.resolve({ id: open.id }) }))).not.toContain("Serahkan Semua yang Siap");
    const before = await semua();
    expect(before).toContain("Serahkan 2 Barang");
    expect(before.slice(before.indexOf("Belum bisa ikut"))).toContain("Etiket belum dicetak");
    expect((await post(w.PH, [a, b])).error).toBeUndefined();
    const after = await semua();
    expect(after).toContain("Tidak ada lagi yang siap diserahkan untuk pasien ini.");
    expect(after).toContain(`href="/apotek/serahkan/${open.id}/etiket"`); // the label page of the item just handed over only leads back
  });
});
