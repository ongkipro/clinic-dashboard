// Row 12 (0662): the doctor plans only services offered by this branch (when branch_services is filled) and products not stopped in Stok.
// Existing rows stay, are marked by withOff, and can still be removed; plan_change of an old item passes; catalog_off_here isolates branch/tenant/role.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, useRouter: () => ({ refresh() {} }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {} }) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({}) }));

const { publish } = await import("../../src/modules/catalog/catalog");
const { addPlanItem, catalogOff, createPlan, examSheet, openExam, removePlanItem, withOff } = await import("../../src/modules/clinical/exam/exam");
const { OFF_HINT, OFF_LABEL, sellable, tickedAtFirst } = await import("../../src/modules/clinical/exam/plan-state");
const { signRecord } = await import("../../src/modules/clinical/records/records");
const { createRequest, decideRequest } = await import("../../src/modules/clinical/requests/requests");
const { saveItem } = await import("../../src/modules/inventory/stock");
const { setServices } = await import("../../src/modules/org/branches/branches");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { resolveContext } = await import("../../src/modules/org/identity");
const { itemAction } = await import("../../src/app/(app)/pemeriksaan/actions");
const { decideRequestAction } = await import("../../src/app/(app)/permintaan/actions");
const { loadNew } = await import("../../src/app/(app)/permintaan/data");
const { loadVisit } = await import("../../src/app/(app)/pendampingan/data");
const { NewRequestForm } = await import("../../src/app/(app)/permintaan/forms");
const { setPackageSale } = await import("../../src/modules/packages/on-sale");
const { choosePackage } = await import("../../src/modules/pharmacy/choices");
const { PlanCard } = await import("../../src/app/(app)/pemeriksaan/forms");
const { ChoiceRow } = await import("../../src/app/(app)/pendampingan/choice-rows");
const { code, key, packageWorld, why } = await import("../packages/package-world");
const { stepUpForTests } = await import("../support/step-up");
type W = Awaited<ReturnType<typeof packageWorld>>;
type P = W["DOC"];

let w: W;
let DOC1: P;
let DOC2: P;
let BDOC: P;
let prodUnreg: { itemId: string; versionId: string };
let prodStopped: { itemId: string; versionId: string };

beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
  DOC1 = { ...w.DOC, branch: w.A.b1 };
  DOC2 = { ...w.DOC, branch: w.A.b2 };
  BDOC = await w.person(w.B, "doctor", w.B.b1);
  const mkProd = (c: string, name: string) => w.as(w.OWN, (db) => publish(db, { kind: "product", code: c }, {
    name, tax_category: "taxable_goods", tax_basis: "Produk", normal_price: 200_000,
  } as never, "Produk uji"));
  prodUnreg = await mkProd("OF-UNREG", "Krim Tanpa Stok");
  prodStopped = await mkProd("OF-STOP", "Krim Dihentikan");
}, 300_000);
afterAll(async () => { await w?.close(); });

async function openDraft(doc: P, branch: string, name: string) {
  const pid = await w.patient(w.A, branch, name);
  const v = await w.visit(pid, branch);
  const { examId } = await w.as(doc, (db) => openExam(db, key(), v));
  const { planId } = await w.as(doc, (db) => createPlan(db, key(), examId, "Program Uji", "Kondisi uji"));
  return { pid, v, examId, planId };
}

const postItem = (p: P, x: { v: string; examId: string; planId: string }, versionId: string) =>
  post(p, itemAction, { visit: x.v, exam: x.examId, plan: x.planId, version: versionId, stage: "1", qty: "1" });
async function post<S extends { error?: string }>(p: P, act: (s: S, f: FormData) => Promise<S>, fields: Record<string, string>) {
  const context = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
  io.rc = { kind: "ok", active: { context } };
  const c = renderedContext(context);
  const f = new FormData();
  for (const [n, val] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b ?? "", key: key(), ...fields })) f.append(n, val);
  return act({} as S, f);
}

describe("Row 12: branch offer and stopped stock checks on plan_items", () => {
  it("empty branch_services allows all; once filled, unlisted services and stopped products are refused while another branch and unregistered products pass", async () => {
    // 1. Empty branch_services allows both facial and laser, and a product without a stock item is allowed
    const d1 = await openDraft(DOC1, w.A.b1, "Pasien Kosong");
    const preLaser = await w.as(DOC1, (db) => addPlanItem(db, key(), d1.examId, d1.planId, { stage: 1, catalog_version_id: w.laserV, qty: 1 }));
    const preStop = await w.as(DOC1, (db) => addPlanItem(db, key(), d1.examId, d1.planId, { stage: 1, catalog_version_id: prodStopped.versionId, qty: 1 }));
    expect((await w.as(DOC1, (db) => addPlanItem(db, key(), d1.examId, d1.planId, { stage: 1, catalog_version_id: prodUnreg.versionId, qty: 1 }))).itemId).toBeTruthy();

    // 2. Now restrict b1 to facial only, set b2 to laser, and stop prodStopped in Stok
    await w.as(w.OWN, (db) => setServices(db, w.A.b1, [w.facial]));
    await w.as(w.OWN, (db) => setServices(db, w.A.b2, [w.laser]));
    const { itemId: stockId } = await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: prodStopped.itemId, unit: "tube", storage: "ruang", highValue: false, active: true }));
    await w.as(w.PH, (db) => saveItem(db, key(), stockId, { unit: "tube", storage: "ruang", highValue: false, active: false }));

    // 3. plan_item_add at b1 refuses laser and stopped product, allows facial and unregistered product
    expect(await why(w.as(DOC1, (db) => addPlanItem(db, key(), d1.examId, d1.planId, { stage: 2, catalog_version_id: w.laserV, qty: 1 })))).toBe("ERR_INVALID_INPUT:service_not_here");
    expect(await why(w.as(DOC1, (db) => addPlanItem(db, key(), d1.examId, d1.planId, { stage: 2, catalog_version_id: prodStopped.versionId, qty: 1 })))).toBe("ERR_INVALID_INPUT:item_stopped");
    expect((await w.as(DOC1, (db) => addPlanItem(db, key(), d1.examId, d1.planId, { stage: 1, catalog_version_id: w.facialV, qty: 1 }))).itemId).toBeTruthy();
    expect((await w.as(DOC1, (db) => addPlanItem(db, key(), d1.examId, d1.planId, { stage: 2, catalog_version_id: prodUnreg.versionId, qty: 1 }))).itemId).toBeTruthy();

    // 4. Branch b2 with laser allows laser, refuses facial
    const d2 = await openDraft(DOC2, w.A.b2, "Pasien Cabang Dua");
    expect((await w.as(DOC2, (db) => addPlanItem(db, key(), d2.examId, d2.planId, { stage: 1, catalog_version_id: w.laserV, qty: 1 }))).itemId).toBeTruthy();
    expect(await why(w.as(DOC2, (db) => addPlanItem(db, key(), d2.examId, d2.planId, { stage: 1, catalog_version_id: w.facialV, qty: 1 })))).toBe("ERR_INVALID_INPUT:service_not_here");

    // 5. Items planned before stay, are marked by withOff, unticked by tickedAtFirst (still sellable), and can be removed
    const offB1 = await w.as(DOC1, catalogOff);
    expect(offB1.get(w.laser)).toBe("service_not_here");
    expect(offB1.get(prodStopped.itemId)).toBe("item_stopped");
    expect(offB1.has(w.facial)).toBe(false);
    expect(offB1.has(prodUnreg.itemId)).toBe(false);

    const sheet = await w.as(DOC1, (db) => examSheet(db, d1.v));
    const marked = withOff(sheet.plans, offB1);
    const items = marked[0].items;
    const laserItem = items.find((i) => i.id === preLaser.itemId)!;
    const stopItem = items.find((i) => i.id === preStop.itemId)!;
    const facialItem = items.find((i) => i.item_id === w.facial)!;
    expect(laserItem.off).toBe("service_not_here");
    expect(stopItem.off).toBe("item_stopped");
    expect(facialItem.off).toBeUndefined();
    expect(sellable(laserItem)).toBe(true);
    expect(tickedAtFirst(laserItem, items)).toBe(false);
    expect(tickedAtFirst(stopItem, items)).toBe(false);
    expect(tickedAtFirst(facialItem, items)).toBe(true);

    // UI marks in PlanCard, AddItem hint, and ChoiceRow
    const ctx = { t: w.A.tenantId, r: "doctor", b: w.A.b1 } as never;
    const catalog = [
      { versionId: w.facialV, name: "Facial Paket", kind: "service" },
      { versionId: w.laserV, name: "Laser Paket", kind: "service", off: "service_not_here" as const },
      { versionId: prodStopped.versionId, name: "Krim Dihentikan", kind: "product", off: "item_stopped" as const },
    ];
    const cardHtml = renderToStaticMarkup(createElement(PlanCard, { ids: { ctx, visit: d1.v, exam: d1.examId }, plan: marked[0], catalog, editable: true }));
    expect(cardHtml).toContain(OFF_LABEL.service_not_here);
    expect(cardHtml).toContain(OFF_LABEL.item_stopped);
    expect(cardHtml).toContain(OFF_HINT);
    const rowHtml = renderToStaticMarkup(createElement(ChoiceRow, { item: laserItem, plan: marked[0].title, note: "", ticked: false }));
    expect(rowHtml).toContain(OFF_LABEL.service_not_here);

    // Existing off item can still be removed
    await w.as(DOC1, (db) => removePlanItem(db, key(), d1.examId, preStop.itemId));

    // 6. Clinical requests: approved addition of off service is refused; approved plan_change of an old off item passes
    await w.as(DOC1, (db) => signRecord(db, key(), d1.examId, stepUpForTests()));
    const { requestId: addReq } = await w.as(w.NUR, (db) => createRequest(db, key(), d1.v, {
      kind: "addition", planId: d1.planId, catalogVersionId: w.laserV, stage: 2, qty: 1, reason: "Tambah laser",
    }));
    expect(await why(w.as(DOC1, (db) => decideRequest(db, key(), addReq, true, null)))).toBe("ERR_INVALID_INPUT:service_not_here");
    expect((await post(DOC1, decideRequestAction, { request: addReq, visit: d1.v, decision: "approve", reason: "" })).error).toMatch(/^Belum disetujui\. Layanan ini belum tersedia di cabang ini\. Tolak permintaan ini,/);
    expect((await w.h.admin.query(`select state from clinical_requests where id = $1`, [addReq])).rows[0].state).toBe("pending");
    const { requestId: chgReq } = await w.as(w.NUR, (db) => createRequest(db, key(), d1.v, {
      kind: "plan_change", planId: d1.planId, targetItemId: preLaser.itemId, catalogVersionId: w.laserV, stage: 1, qty: 2, reason: "Ubah jumlah laser lama",
    }));
    expect((await w.as(DOC1, (db) => decideRequest(db, key(), chgReq, true, null))).state).toBe("approved");

    // 7. catalog_off_here isolation: b2 does not see b1's off laser; clinic B sees nothing; cashier is refused
    const offB2 = await w.as(DOC2, catalogOff);
    expect(offB2.has(w.laser)).toBe(false);
    expect(offB2.get(w.facial)).toBe("service_not_here");
    expect((await w.as(BDOC, catalogOff)).size).toBe(0);
    expect(await code(w.as(w.FO, catalogOff))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(w.BC, catalogOff))).toBe("ok");

    // 8. itemAction gives the Indonesian refusal sentences
    const d3 = await openDraft(DOC1, w.A.b1, "Pasien Kata Tolak");
    expect(await postItem(DOC1, d3, w.laserV)).toMatchObject({
      error: "Layanan ini belum tersedia di cabang ini. Pilih layanan lain, atau minta Admin Pusat menambahkannya di Data Cabang, bagian Layanan Tersedia.",
    });
    expect(await postItem(DOC1, d3, prodStopped.versionId)).toMatchObject({
      error: "Produk ini sudah dihentikan di Stok. Pilih produk lain.",
    });
  }, 120_000);

  it("a package that is not sold any more (0664) is marked for the doctor, not offered by the BC unless chosen, and left out of Usul Permintaan", async () => {
    await w.as(w.OWN, (db) => setServices(db, w.A.b1, [w.facial]));
    const pkg = await w.packageItem("OF-PKG", 900_000, [{ serviceItemId: w.facial, count: 2 }]);
    const kept = await w.packageItem("OF-KEEP", 900_000, [{ serviceItemId: w.facial, count: 2 }]);
    const versionOf = async (item: string) => (await w.h.admin.query(`select id from catalog_versions where item_id = $1 and state = 'active'`, [item])).rows[0].id as string;
    const signed = async (name: string) => {
      const d = await openDraft(DOC1, w.A.b1, name);
      const { itemId } = await w.as(DOC1, async (db) => addPlanItem(db, key(), d.examId, d.planId, { stage: 1, catalog_version_id: await versionOf(pkg), qty: 1 }));
      await w.as(DOC1, (db) => signRecord(db, key(), d.examId, stepUpForTests()));
      return { ...d, itemId };
    };
    const open = await signed("Pasien Paket Terbuka");
    const chosen = await signed("Pasien Paket Dipilih");
    await w.as(w.BC, (db) => choosePackage(db, key(), chosen.v, chosen.itemId));
    const at = async (p: P) => { io.rc = { kind: "ok", active: { context: await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), roles: [p.role] } }; };
    const offered = async (v: string) => { await at(w.BC); const d = await loadVisit(v); return d.kind === "ok" ? d.offered.map((o) => o.id) : d.kind; };
    const asked = async () => { await at(w.BC); const d = await loadNew(null); if (d.kind !== "ok") throw new Error(d.kind); return d; };
    expect(await offered(open.v)).toEqual([open.itemId]);
    expect((await asked()).options.catalog.map((c) => c.catalog_version_id)).toContain(await versionOf(pkg));

    await w.as(w.OWN, (db) => setPackageSale(db, key(), pkg, false, "Diganti paket baru"));
    const off = await w.as(DOC1, catalogOff);
    expect([off.get(pkg), off.has(kept), off.get(prodStopped.itemId)]).toEqual(["package_not_sold_now", false, "item_stopped"]);
    const [plan] = withOff((await w.as(DOC1, (db) => examSheet(db, open.v))).plans, off);
    expect(renderToStaticMarkup(createElement(PlanCard, { ids: { ctx: { t: w.A.tenantId, r: "doctor", b: w.A.b1 } as never, visit: open.v, exam: open.examId }, plan, catalog: [], editable: true }))).toContain(OFF_LABEL.package_not_sold_now);
    expect(await offered(open.v)).toEqual([]);
    expect(await offered(chosen.v)).toEqual([chosen.itemId]); // still there, so it can be taken back

    const d = await asked();
    const versions = d.options.catalog.map((c) => c.catalog_version_id);
    for (const gone of [await versionOf(pkg), w.laserV, prodStopped.versionId]) expect(versions).not.toContain(gone);
    for (const there of [await versionOf(kept), w.facialV, prodUnreg.versionId]) expect(versions).toContain(there);
    const form = (away: boolean) => renderToStaticMarkup(createElement(NewRequestForm, { ctx: d.ctx, plans: [], catalog: d.options.catalog, away, preset: null, canDose: false }));
    expect([d.away, form(d.away).includes(OFF_HINT), form(false).includes(OFF_HINT)]).toEqual([true, true, false]);
  }, 120_000);
});
