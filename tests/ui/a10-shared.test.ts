// A10 (save and refuse), the faults in shared parts: a number is never read as another one, two presses send one request, a foot covers no field,
// and a form names every wrong field at once. What the browser does with it: form-controls, kasir and pasien-baru specs.
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { linesTotal, netPrice } from "../../src/app/(app)/pembelian/po/[id]/ubah/model";
import * as totals from "../../src/app/(app)/pembelian/utang/totals";
import * as lock from "../../src/components/ui/form-input";
import * as form from "../../src/lib/form";
import * as sheet from "../../src/modules/import/sheet";
import { renderedContext } from "../../src/modules/org/context/context";

const io = vi.hoisted(() => ({ ctx: null as unknown, tenant: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`to ${to}`); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: io.ctx, clinic: { name: "Klinik Uji" } } }), appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<typeof import("../../src/db/rls/context")>()), withTenantContext: io.tenant }));
const { groups, regroup } = await import("../../src/app/(app)/katalog/form-parts");
const { outsideLimits } = await import("../../src/app/(app)/katalog/limits");

type Whole = "digits" | "signedDigits" | "rupiah";
const U = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const active = { tenantId: U(1), actingRole: "manager", activeBranchId: U(2), staffId: U(3) } as never;
io.ctx = active;
const ctx = renderedContext(active);
type Answer = { error?: string; fields?: Record<string, string>; n?: number };
const send = (action: unknown, o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: ctx.t, ctx_r: ctx.r, ctx_b: ctx.b, key: U(9), idempotencyKey: U(9), ...o })) f.append(k, v);
  return (action as (p: object, f: FormData) => Promise<Answer>)({}, f);
};
/** The database answers each statement that holds one of these words; what was asked is kept. */
const database = (rows: Record<string, object[]>) => {
  const asked: string[] = [];
  io.tenant.mockImplementation(async (_pool: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({
    query: async (q: string) => { asked.push(q); return { rows: Object.entries(rows).find(([w]) => q.includes(w))?.[1] ?? [] }; } }));
  return asked;
};
beforeEach(() => { io.tenant.mockReset(); });

/** Key by key, then the field is left. */
const typed = (text: string, l: Whole) => lock.settled([...text].reduce((v, k) => (lock.isAllowedLockKey(k, v, v.length, v.length, l) ? lock.sanitizeLockedInput(v + k, l) : v), ""), l);
const pasted = (text: string, l: Whole) => lock.settled(lock.sanitizeLockedInput(text, l), l);

describe("a whole number is never read as another one (A10-02)", () => {
  it("typed or pasted, 2.5 stays 2.5 and is refused in the field with one sentence", () => {
    for (const l of ["digits", "signedDigits", "rupiah"] as const) for (const x of ["2.5", "2,5", "100.5", "100,5", "0.5", "1.00", "1,000", "1.0000", "1.500.00", "12.34.567"]) {
      for (const put of [typed, pasted]) {
        const kept = put(x, l);
        expect(form.wholeOf(kept), `${l} ${x} -> ${kept}`).toBeNaN();
        expect(lock.numberFault(kept, l), `${l} ${x} -> ${kept}`).toMatch(/^Tulis (rupiah|angka) bulat/);
      }
    }
  });
  it("a true thousands point works, typed and pasted, also with Rp, a dash behind it or cents of zero", () => {
    for (const [x, n] of [["2", 2], ["1000", 1000], ["1.000", 1000], ["1.250.000", 1_250_000], ["Rp 1.250.000", 1_250_000], ["Rp250.000,-", 250_000], ["1.000.000,00", 1_000_000], ["1,000,000", 1_000_000], ["500000.00", 500_000]] as const)
      for (const l of ["digits", "rupiah"] as const) {
        expect(form.wholeOf(pasted(x, l)), `${l} ${x}`).toBe(n);
        if (/^[\d.]+$/.test(x) && !x.endsWith(".00")) expect(form.wholeOf(typed(x, l)), `${l} ${x}`).toBe(n);
        expect(lock.numberFault(pasted(x, l), l)).toBeNull();
      }
    expect([pasted("1.000", "digits"), pasted("1.000", "rupiah")]).toEqual(["1000", "1.000"]); // a digits field is sent without points
  });
  it("the browser itself holds the form back", () => {
    for (const l of ["digits", "rupiah"] as const) {
      const p = new RegExp(`^(?:${/pattern="([^"]+)"/.exec(html(h(lock.FormInput, { lock: l, name: "x" })))![1]})$`, "v");
      expect(["2.5", "100,5", "-5", "1.00", "2", "1.000", "1.250.000"].map((x) => p.test(x)), l).toEqual([false, false, false, false, true, true, true]);
    }
  });
  it("the server reads the same rule", () => {
    expect(["2", "1.000", "1.250.000", "Rp1.250.000", " 7 "].map(form.wholeOf)).toEqual([2, 1000, 1_250_000, 1_250_000, 7]);
    for (const x of ["2.5", "2,5", "100.5", "1.00", "1e3", "0x10", "-5", "", "dua", "9".repeat(20)]) expect(form.wholeOf(x), x).toBeNaN();
  });
  it("the actions refuse 2.5 before the database, where some read it as 2", async () => {
    const { createLevelAction } = await import("../../src/app/(app)/katalog/member/actions");
    expect((await send(createLevelAction, { name: "Emas", deposit: "100.5", percent: "2.5", days: "2.5", scope: "all" })).fields).toEqual({
      deposit: "Isi deposit dalam rupiah. Contoh: 5.000.000.", percent: "Isi potongan, 1 sampai 99 persen.", days: "Isi masa member, 1 sampai 1.095 hari." });
    const { saveWebFieldAction } = await import("../../src/app/(app)/situs/actions");
    expect((await send(saveWebFieldAction, { itemId: U(4), publicSlug: "laser", purpose: "Bekas luka", performedBy: "Dokter", sessions: "2.5" })).error).toBe("Jumlah sesi harus 1 sampai 50.");
    const { createPromoAction } = await import("../../src/app/(app)/situs/promo/actions");
    const promo = { code: "PROMO1", quota: "10", validFrom: "2026-12-01", validTo: "2026-12-31", discountKind: "percent", discountValue: "10", itemIds: U(4) };
    expect((await send(createPromoAction, { ...promo, perPatientLimit: "2.5" })).error).toBe("Batas pemakaian per pasien harus 1 sampai 1.000, atau kosongkan bila tanpa batas.");
    expect((await send(createPromoAction, { ...promo, minItems: "2.5" })).error).toContain("Jumlah tindakan minimal 2");
    const { takeOffAction } = await import("../../src/app/(app)/piutang/actions");
    expect((await send(takeOffAction, { line: U(4), qty: "2.5", reason: "salah pilih" })).fields).toEqual({ qty: "Isi jumlah yang dibatalkan." });
    expect(io.tenant).not.toHaveBeenCalled();
  });
  it("Katalog groups an amount while it is typed, but not one with a mark of its own", () => {
    const key = (text: string) => [...text].reduce((v, k) => (groups(v, v + k, k) ? regroup(v + k, v.length + 1, false).value : v + k), "");
    expect([key("1250000"), key("1.250.000"), key("1000"), key("100.5"), key("100,5"), key("2.5")]).toEqual(["1.250.000", "1.250.000", "1.000", "100.5", "100,5", "2.5"]);
    expect(groups("100.5", "100", null)).toBe(true); // corrected
  });
  it("Buat PO makes no other price of it", () => {
    expect(netPrice(100_000, { kind: "rp", value: "2.5" })).toBeNull();
    expect(linesTotal([{ quantity: "1", price: "100.5" }, { quantity: "1", price: "5.000" }])).toBeNull();
    expect(linesTotal([{ quantity: "2", price: "5.000" }, { quantity: "", price: "" }])).toBe(10_000);
  });
});

it("Cocokkan dengan penerimaan shows no figure while an amount cannot be read (A10-04)", () => {
  const rows = [{ receipt_id: "a", grni: 500_000 }, { receipt_id: "b", grni: 200_000 }];
  expect([totals.unreadable(rows, {}), totals.unreadable(rows, { a: "600.000" }, "77.000"), totals.unreadable(rows, { b: "" })]).toEqual([false, false, false]);
  expect([totals.unreadable(rows, { a: "100,5" }), totals.unreadable(rows, { b: "-5" }), totals.unreadable(rows, {}, "2.5"), totals.unreadable([rows[0]], { b: "2.5" })]).toEqual([true, true, true, false]);
});

it("a piece is counted whole; a tube, a millilitre and stock that lies in parts are not held to it (A10-05)", () => {
  const no = (unit: string, counted: string, has = 9) => sheet.partOfPiece({ name: "Masker", unit, has }, counted);
  expect(no("pcs", "2.5")).toBe("Masker: pcs dihitung utuh, tanpa koma.");
  expect([no("pcs", "2"), no("ml", "2.5"), no("tube", "2.5"), no("pcs", "2.5", 9.5)]).toEqual([undefined, undefined, undefined, undefined]);
});

describe("a count is refused at its line, with nothing written (A10-05, A10-21)", () => {
  it("Hitung Stok: 2,5 pcs is refused at its line, 2,5 ml is not; barang temuan too", async () => {
    const { submitCountAction, addFoundAction } = await import("../../src/app/(app)/stok/actions");
    const asked = database({ "from stock_count_lines": [{ id: U(5), unit: "pcs", has: "9" }, { id: U(6), unit: "ml", has: "9" }], "from stock_items": [{ unit: "pcs" }] });
    const a = await send(submitCountAction, { count: U(4), do: "save", [`c:${U(6)}`]: "2,5", [`w:${U(6)}`]: "", [`t:${U(6)}`]: "Serum", [`c:${U(5)}`]: "2,5", [`w:${U(5)}`]: "", [`t:${U(5)}`]: "Masker batch A" });
    expect(a).toMatchObject({ error: "Masker batch A: pcs dihitung utuh, tanpa koma.", n: 0 });
    const b = await send(addFoundAction, { count: U(4), found_item: U(5), batch_no: "A1", expiry: "2027-01-01", counted: "2,5", note: "di laci", source: "jelas" });
    expect(b.error).toBe("Barang temuan: pcs dihitung utuh, tanpa koma.");
    expect(asked).toHaveLength(2);
  });
  it("Hitung Ruang and Minta Isi Ruang mark every wrong line", async () => {
    const { countAction, refillAction, issueRefillAction } = await import("../../src/app/(app)/ruang/stok/actions");
    const wrong = `Tulis jumlahnya dengan benar. ${sheet.QTY_HINT}`;
    for (const [act, o] of [[refillAction, { depot: U(4) }], [issueRefillAction, { refill: U(4), from: U(7) }], [countAction, { depot: U(4), batch: U(5) }]] as const)
      expect(await send(act, { ...o, [`q:${U(5)}`]: "abc", [`q:${U(6)}`]: "1.5" })).toMatchObject({ error: "Ada 2 isian yang perlu diperbaiki.", fields: { [`q:${U(5)}`]: wrong, [`q:${U(6)}`]: wrong } });
    expect((await send(countAction, { depot: U(4), batch: U(5) })).fields).toEqual({ [`q:${U(5)}`]: "Isi jumlahnya. Tulis 0 bila tidak ada." });
    expect(io.tenant).not.toHaveBeenCalled();
    const item = { name: "Kasa", unit: "pcs", batches: [{ batch_id: U(5), quantity: 9 }] };
    const asked = database({ room_stock_list: [{ r: { rooms: [{ id: U(4), items: [item] }] } }] });
    expect(await send(countAction, { depot: U(4), batch: U(5), [`q:${U(5)}`]: "2,5" })).toMatchObject({ n: 0, fields: { [`q:${U(5)}`]: "Kasa: pcs dihitung utuh, tanpa koma." } });
    expect(asked).toHaveLength(1);
  });
});

it("Bahan Tambahan: 0 is refused by the rule it breaks, not as if nothing was typed (A10-19)", async () => {
  const { extraMaterialAction } = await import("../../src/app/(app)/ruang/actions");
  expect((await send(extraMaterialAction, { visit: U(4), item: U(5), depot: U(6), stock: U(7), qty: "0" })).error).toBe(`Jumlah harus lebih dari 0. ${sheet.QTY_HINT}`);
});

it("a refusal without a form answer stands in the same panel with a sign as every other (A10-27b)", async () => {
  const { RefusalAlert } = await import("../../src/components/ui/refusal-alert");
  const { FormNotice } = await import("../../src/components/ui/form-notice");
  const box = (x: string) => /<p[^>]* class="([^"]*)"/.exec(x)?.[1].split(" ").filter((c) => c !== "data-twice:sr-only").sort();
  const out = html(h(RefusalAlert, { state: { error: "Belum bisa." } }));
  expect(out).toContain("<svg");
  expect(box(out)).toEqual(box(html(h(FormNotice, { answer: { error: "Belum bisa." } }))));
});

it("two presses in the same moment send once, and the form sends again after its answer (A10-07)", async () => {
  vi.useFakeTimers();
  const { maySend, hold } = await import("../../src/components/ui/one-send");
  const a = {}, b = {};
  expect([maySend(a), maySend(a), maySend(b)]).toEqual([true, false, true]);
  const first = hold(a), second = hold(a); // the button and the key both know that the action runs
  vi.runAllTimers();
  expect(maySend(a)).toBe(false);
  first();
  expect(maySend(a)).toBe(false);
  second(); // answered, a refusal too
  expect(maySend(a)).toBe(true);
  vi.useRealTimers();
});

it("a form that asked the server before it goes out is sent on by the same press, a press beside it is not (Catat Biaya)", async () => {
  const { maySend, hold, sendOn } = await import("../../src/components/ui/one-send");
  const went: boolean[] = [];
  const form = { requestSubmit() { went.push(maySend(form)); } };
  const answered = hold(form); // the question itself marks the form as sending
  form.requestSubmit();
  sendOn(form);
  form.requestSubmit();
  answered();
  expect(went).toEqual([false, true, false]);
});

it("a field under the foot is brought above it, and never above the window (A10-09)", async () => {
  const { underFoot } = await import("../../src/components/ui/foot-clear");
  expect(underFoot({ top: 790, bottom: 826 }, 803, 0)).toBe(31); // Terima Pembayaran at 1440x900
  expect(underFoot({ top: 600, bottom: 700 }, 803, 0)).toBe(0);
  expect(underFoot({ top: 100, bottom: 1200 }, 803, 0)).toBe(92); // higher than the window: its beginning stays in view
});

describe("every wrong field in one answer (A10-24)", () => {
  it("one keeps its own sentence, more are counted", () => {
    expect(form.refusedFields({ a: null, b: false, c: undefined })).toBeNull();
    expect(form.refusedFields({ a: "Isi nama.", b: null })).toEqual({ error: "Isi nama.", fields: { a: "Isi nama." } });
    expect(form.refusedFields({ a: "Isi nama.", b: "Isi harga." })).toEqual({ error: "Ada 2 isian yang perlu diperbaiki.", fields: { a: "Isi nama.", b: "Isi harga." } });
  });
  it("Kode Promo marks every wrong field, also the lists and the hours, and the key stays", async () => {
    const { createPromoAction, versionPromoAction, quotaPromoAction } = await import("../../src/app/(app)/situs/promo/actions");
    const terms = { validFrom: "2026-12-31", validTo: "2026-12-01", discountKind: "percent", discountValue: "101", perPatientLimit: "2.5", minItems: "1", fromTime: "10:00" };
    const wrong = ["discountValue", "itemIds", "minItems", "perPatientLimit", "toTime", "validTo"];
    const made = await send(createPromoAction, { ...terms, code: "a b", quota: "0" });
    expect(made).toMatchObject({ error: "Ada 8 isian yang perlu diperbaiki.", n: 0 });
    expect(Object.keys(made.fields!).sort()).toEqual(["code", "quota", ...wrong].sort());
    expect(Object.keys((await send(versionPromoAction, { ...terms, promoId: U(4) })).fields!).sort()).toEqual(wrong);
    expect(await send(quotaPromoAction, { promoId: U(4), quota: "0" })).toMatchObject({ error: "Kuota harus 1 sampai 1.000.000.", fields: { quota: "Kuota harus 1 sampai 1.000.000." } });
    expect(io.tenant).not.toHaveBeenCalled();
  });
  it("Katalog and Master Layanan say a wrong code together with the rest, and measure nothing with a price that is not there", async () => {
    const { publishAction } = await import("../../src/app/(app)/katalog/actions");
    const { publishServiceAction } = await import("../../src/app/(app)/layanan/actions");
    const good = { name: "Serum", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: "100.000", reason: "Barang baru", kind: "product", code: "SERUM-1" };
    const keys = async (act: unknown, o: Record<string, string>) => Object.keys((await send(act, o)).fields ?? {}).sort();
    expect(await keys(publishAction, { ...good, code: "x", name: "S", reason: "", normal_price: "", booking_dp_enabled: "1", booking_dp_amount: "50.000", stock: "1", stock_unit: "" }))
      .toEqual(["code", "name", "normal_price", "reason", "stock_unit"]);
    expect(await send(publishAction, { ...good, code: "x" })).toMatchObject({ error: "Pilih jenis dan isi kode (huruf, angka, tanda hubung).", fields: { code: "Huruf, angka, tanda hubung; minimal 2." } });
    expect((await send(publishAction, { ...good, normal_price: "2.5" })).error).toContain("Harga normal: tulis angka bulat");
    expect(await keys(publishServiceAction, { ...good, code: "x", reason: "", tax_category: "", prep_min: "2.5", treatment_min: "", buffer_min: "10", bhp_material_0: "Kasa", bhp_unit_0: "pcs", bhp_qty_0: "0", bhp_material_1: "", bhp_unit_1: "ml", bhp_qty_1: "1" }))
      .toEqual(["bhp_material_1", "bhp_qty_0", "code", "prep_min", "reason", "tax_category", "treatment_min"]);
    expect(io.tenant).not.toHaveBeenCalled();
  });
  it("the limits of Katalog and Master Layanan name all of them", () => {
    const x = { name: "A", normal_price: 100_000, tax_basis: "ab", min_dp_pct: 101 } as Parameters<typeof outsideLimits>[0];
    expect(outsideLimits(x)).toEqual({ error: "Ada 3 isian yang perlu diperbaiki.", fields: { name: "2 sampai 120 huruf.", tax_basis: "3 sampai 300 huruf.", min_dp_pct: "0 sampai 100." } });
    expect(outsideLimits({ ...x, tax_basis: "Jasa", min_dp_pct: 50 })?.error).toBe("Isi nama, 2 sampai 120 huruf.");
  });
});
