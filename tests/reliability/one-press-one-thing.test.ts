// Outside review of 25 Dec 2026 (015, 017): one form key stands for one thing. The answer of a press was lost, the person changes the form and presses again: the second press
// is refused or gives the first answer; it never does a second thing beside the first, and never says "saved" for what was left out. Real database. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resolveContext } from "../../src/modules/org/identity";
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { issueRefill, requestRefill } from "../../src/modules/inventory/rooms";
import { publish } from "../../src/modules/catalog/catalog";
import { openIntake, visitIntake } from "../../src/modules/clinical/intake/intake";
import { examSheet, openExam } from "../../src/modules/clinical/exam/exam";
import { prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { goodsWorld, type GoodsWorld, key, type Person } from "../support/goods-world";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({ stepUp: async () => null, freshStepUp: async () => null }) }));

const { extraMaterialAction } = await import("../../src/app/(app)/ruang/actions");
const { labelAction } = await import("../../src/app/(app)/apotek/actions");
const { holdAction, saveItemAction } = await import("../../src/app/(app)/stok/actions");
const { supplierAction } = await import("../../src/app/(app)/pembelian/actions");
const { saveAction } = await import("../../src/app/(app)/pendampingan/actions");
const { INTAKE_STALE_VERSION } = await import("../../src/app/(app)/pendampingan/labels");
const { INTAKE_QUESTION } = await import("../../src/app/(app)/pemeriksaan/safety");
const { createLeadAction } = await import("../../src/app/(app)/lead/actions");

let w: GoodsWorld;
beforeAll(async () => { w = await goodsWorld("Satu Tekan"); io.pool = w.app; setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) }); }, 300_000);
afterAll(() => { setKekRingForTests(undefined); return w?.close(); });
type S = { n?: number; error?: string; ok?: string; shown?: string };
async function press(act: (p: S, f: FormData) => Promise<S>, p: Person, k: string, o: Record<string, string | string[]>): Promise<S> {
  const context = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
  io.rc = { kind: "ok", active: { context } };
  const f = new FormData();
  for (const [name, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: k, ...o })) for (const x of [v].flat()) f.append(name, x);
  return act({ n: 3 }, f);
}
const count = async (sql: string, args: unknown[]) => (await w.h.admin.query(sql, args)).rows[0].n as number;
const visit = async () => (await w.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
  [w.tenantId, w.b1, await w.patient(w, "Pasien Tekan"), w.FO.staffId])).rows[0].id as string;

describe("a second press with the same key and another choice", () => {
  it("Bahan Tambahan: taken from the room or asked from the pharmacist: only what was pressed first is done", async () => {
    const it1 = await w.item("material", "ST-KAP"); await w.stock(it1, "20");
    const store = await w.depot(w.b1), room = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Tekan", kind: "ruang" }))).depotId;
    const { refillId } = await w.as(w.NUR, (db) => requestRefill(db, key(), room, { lines: [{ itemId: it1.id, quantity: "10" }] }));
    await w.as(w.PH, (db) => issueRefill(db, key(), refillId, { fromDepotId: store, lines: [{ itemId: it1.id, quantity: "10" }] }));
    const { visit: v, planItem } = await w.performed(it1.version);
    await w.raw(`with x as (delete from treatment_executions where visit_id = $1) update treatment_executions set state = state where false`, [v]); // still to be done
    const k = key(), f = { visit: v, item: planItem, depot: room, stock: it1.id, qty: "2" };
    const asked = () => count(`select count(*)::int n from material_requests where visit_id = $1`, [v]);
    const first = await press(extraMaterialAction, w.NUR, k, { ...f, how: "room" });
    expect(first).toMatchObject({ n: 4, ok: "Tercatat dipakai dari stok ruang." });
    const before = await asked();
    expect(await press(extraMaterialAction, w.NUR, k, { ...f, how: "ask" })).toMatchObject({ n: 3, error: expect.stringMatching(/Muat ulang halaman/) });
    expect(await asked()).toBe(before);
    expect(await press(extraMaterialAction, w.NUR, k, { ...f, how: "room" })).toMatchObject({ n: 4, ok: "Tercatat dipakai dari stok ruang." });
    expect(await asked()).toBe(before);
    // the other way round
    const k2 = key(), used = () => count(`select count(*)::int n from material_consumptions c join material_requests r on r.id = c.request_id where r.visit_id = $1`, [v]);
    expect(await press(extraMaterialAction, w.NUR, k2, { ...f, how: "ask" })).toMatchObject({ n: 4, ok: "Permintaan bahan tambahan dikirim ke apoteker." });
    const usedBefore = await used();
    expect(await press(extraMaterialAction, w.NUR, k2, { ...f, how: "room" })).toMatchObject({ n: 3, error: expect.stringMatching(/Muat ulang halaman/) });
    expect(await used()).toBe(usedBefore);
  });
  it("Cetak Etiket: one item, then that item with another: the first counts one print", async () => {
    const ids: string[] = [];
    for (const code of ["ST-E1", "ST-E2"]) {
      const it1 = await w.item("product", code); await w.stock(it1, "5");
      const b = await w.sell(it1, 1, w.patients[1]); await w.pay(b);
      const id = (await w.h.admin.query(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [b.invoiceId])).rows[0].id as string;
      await w.as(w.PH, (db) => prepareDispensing(db, key(), id)); ids.push(id);
    }
    const k = key(), printed = async () => (await w.h.admin.query(`select print_count n from labels where dispensing_id = any($1) order by array_position($1, dispensing_id)`, [ids])).rows.map((r) => Number(r.n));
    expect(await press(labelAction, w.PH, k, { dispensing: ids[0] })).toMatchObject({ n: 4 });
    expect(await press(labelAction, w.PH, k, { dispensing: ids })).toMatchObject({ n: 4 });
    expect(await printed()).toEqual([1, 1]);
  });
  it("Simpan Draf: other goals of the patient are refused, not dropped under \"Draf tersimpan\"", async () => {
    const v = await visit(), { intakeId } = await w.as(w.BC, (db) => openIntake(db, key(), v));
    const shown = (await w.as(w.BC, (db) => visitIntake(db, v))).intake!.version;
    const k = key(), f = { intake: intakeId, visit: v, intent: "save", complaint: "Kulit kusam", shown };
    expect(await press(saveAction, w.BC, k, { ...f, hope: "Kulit lebih cerah" })).toMatchObject({ n: 4, ok: "Draf tersimpan." });
    expect(await press(saveAction, w.BC, k, { ...f, hope: "Kulit lebih cerah" })).toMatchObject({ n: 4, ok: "Draf tersimpan." });
    expect(await press(saveAction, w.BC, k, { ...f, hope: "Bekas jerawat hilang" })).toMatchObject({ n: 3, error: expect.stringMatching(/Muat ulang halaman/) });
  });
  it("Row 1b: emptied safety question blocks send with returned shown, removed fact is absent on examSheet, post without kinds removes nothing", async () => {
    const DOC = await w.person(w, "doctor");
    const v = await visit(), { intakeId } = await w.as(w.BC, (db) => openIntake(db, key(), v));
    const v0 = (await w.as(w.BC, (db) => visitIntake(db, v))).intake!.version;
    const kinds = "allergy,medication,pregnancy,condition,skincare,prior_treatment,note";
    // Save with answered safety questions and a condition
    const s1 = await press(saveAction, w.BC, key(), {
      intake: intakeId, visit: v, intent: "save", complaint: "Jerawat", kinds, shown: v0,
      ans_allergy: "no", ans_medication: "no", ans_pregnancy: "no", fact_condition: "Asma ringan",
    });
    expect(s1).toMatchObject({ ok: "Draf tersimpan.", shown: expect.any(String) });
    // Stale shown is refused with INTAKE_STALE_VERSION
    expect(await press(saveAction, w.BC, key(), { intake: intakeId, visit: v, intent: "save", complaint: "Lama", kinds, shown: v0 })).toMatchObject({ error: INTAKE_STALE_VERSION });
    // Post without kinds removes nothing
    const sKeep = await press(saveAction, w.BC, key(), { intake: intakeId, visit: v, intent: "save", complaint: "Jerawat", shown: s1.shown! });
    expect(sKeep).toMatchObject({ ok: "Draf tersimpan.", shown: expect.any(String) });
    expect((await w.as(w.BC, (db) => visitIntake(db, v))).intake!.facts.map((x) => x.kind)).toContain("condition");
    // Empty allergy (safety question) and condition, press Kirim ke Dokter -> saved, not sent, question named, new shown returned
    const s2 = await press(saveAction, w.BC, key(), {
      intake: intakeId, visit: v, intent: "send", send_key: key(), complaint: "Jerawat", kinds, shown: sKeep.shown!,
      ans_medication: "no", ans_pregnancy: "no",
    });
    expect(s2.error).toContain("Draf tersimpan, tetapi belum terkirim.");
    expect(s2.error).toContain(INTAKE_QUESTION.allergy.ask);
    expect(s2.shown).toBeTruthy();
    expect((await w.as(w.BC, (db) => visitIntake(db, v))).intake!.facts.map((x) => x.kind)).toEqual(["medication", "pregnancy"]);
    // Answer allergy and send with returned shown -> sent; examSheet shows no removed condition
    const s3 = await press(saveAction, w.BC, key(), {
      intake: intakeId, visit: v, intent: "send", send_key: key(), complaint: "Jerawat", kinds, shown: s2.shown!,
      ans_allergy: "no", ans_medication: "no", ans_pregnancy: "no",
    });
    expect(s3).toMatchObject({ ok: "Terkirim ke dokter. Dokter melihat intake ini di pemeriksaan." });
    await w.as(DOC, (db) => openExam(db, key(), v));
    const sheet = await w.as(DOC, (db) => examSheet(db, v));
    expect(sheet.intake?.facts.some((x) => x.kind === "condition")).toBe(false);
    expect(sheet.intake?.facts.map((x) => x.kind).sort()).toEqual(["allergy", "medication", "pregnancy"]);
  });
  it("Pemasok: another delivery time is refused, not dropped under a page that says saved", async () => {
    const k = key(), f = { supplier: w.supplier, name: "PT Pemasok Tekan", active: "on", return_days: "" };
    const send = (delivery: string) => press(supplierAction, w.PUR, k, { ...f, delivery }).catch((e: Error) => ({ ok: e.message }) as S);
    expect((await send("2")).ok).toContain("redirect");
    expect((await send("2")).ok).toContain("redirect");
    expect(await send("4")).toMatchObject({ n: 3, error: expect.stringMatching(/Muat ulang halaman/) });
  });
  it("Item baru: another set of branches for the minimum is refused", async () => {
    const made = await w.as(w.OWN, (db) => publish(db, { kind: "material", code: "ST-LVL" }, { name: "Barang ST-LVL", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Uji"));
    const k = key(), f = { catalog_item: made.itemId, unit: "pcs", storage: "ruang", min: "5", target: "10" };
    const send = (level_branch: string[]) => press(saveItemAction, w.PH, k, { ...f, level_branch }).catch((e: Error) => ({ ok: e.message }) as S);
    expect((await send([w.b1])).ok).toContain("redirect");
    expect((await send([w.b1])).ok).toContain("redirect");
    expect(await send([])).toMatchObject({ n: 3, error: expect.stringMatching(/Muat ulang halaman/) });
  });
  it("Tarik Batch: another letter, or none, is refused, not dropped under a batch that says recalled", async () => {
    const it1 = await w.item("product", "ST-TRK"), { batchId } = await w.stock(it1, "5"), k = key();
    const f = { batch: batchId, state: "recalled", reason: "Surat pabrik" };
    for (let i = 0; i < 2; i++) expect(await press(holdAction, w.PH, k, { ...f, letter_no: "SP-1" })).toMatchObject({ n: 4, ok: "Batch ditarik di semua cabang." });
    for (const letter_no of ["", "SP-2"]) expect(await press(holdAction, w.PH, k, { ...f, letter_no })).toMatchObject({ n: 3, error: expect.stringMatching(/Muat ulang halaman/) });
  });
  it("Tambah Lead: another person who brought her, or none, is refused, not dropped under a lead that says created", async () => {
    const CS = await w.person(w, "central_cs"), redirected = (e: Error) => ({ ok: e.message }) as S;
    const f = { source: "referral", contact_name: "Teman Tekan" };
    const send = (k: string, inviter: string) => press(createLeadAction, CS, k, { ...f, inviter }).catch(redirected);
    const brought = async (r: S) => (await w.h.admin.query(`select inviter_id from patient_referrals where lead_id = $1 and state = 'active'`, [/lead\/([0-9a-f-]{36})/.exec(r.ok!)![1]])).rows.map((x) => x.inviter_id as string);
    const k = key(), first = await send(k, w.patients[0]);
    expect(await brought(first)).toEqual([w.patients[0]]);
    expect(await send(k, w.patients[0])).toEqual(first);
    for (const other of ["", w.patients[1]]) expect(await send(k, other), other).toMatchObject({ n: 3, error: expect.stringMatching(/Muat ulang halaman/) });
    const k2 = key(), none = await send(k2, "");
    expect(await send(k2, w.patients[0])).toMatchObject({ n: 3, error: expect.stringMatching(/Muat ulang halaman/) });
    expect(await brought(none)).toEqual([]);
  });
});
