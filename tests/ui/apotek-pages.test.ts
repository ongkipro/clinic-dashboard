// Apotek display rules: the allergy panel of Rincian Penyerahan (clinical safety: only a clear "no" is quiet, everything else is red), the
// batch line, and the pharmacist's home tile for the waiting material returns. tests/pharmacy/pharmacy.test.ts reads the same panel from the database.
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AllergyPanel } from "../../src/app/(app)/apotek/allergy";
import { batchText } from "../../src/app/(app)/apotek/labels";
import { LabelPrint } from "../../src/app/(app)/apotek/label-print";
import { DaysForm } from "../../src/app/(app)/apotek/rx-forms";
import { status } from "../../src/app/(app)/apotek/resep/row";
import type { PickupRow } from "../../src/modules/pharmacy/pickups";
import { coldState } from "../../src/modules/safety/safety";
import { RoleHomeView } from "../../src/app/(app)/ringkasan/peran/role-home-view";
import type { ApotekHome } from "../../src/modules/reporting/dashboards/dashboards";

vi.mock("../../src/app/(app)/apotek/rx-actions", () => ({ daysAction: async () => ({}), splitAction: async () => ({}), copyAction: async () => ({}), pickupAction: async () => ({}), cancelPickupAction: async () => ({}), compoundAction: async () => ({}) }));

const panel = (values: string[], open = true, item = "Serum") => html(h(AllergyPanel, { item, cautions: values.map((value, i) => ({ fact_id: String(i), value })), open, history: "asked" }));
const red = (out: string) => /bg-danger-soft/.exec(out) ? out.slice(out.indexOf("bg-danger-soft"), out.indexOf("</ul>")) : "";

describe("AllergyPanel", () => {
  it("a real allergy: red, with an icon and the word", () => {
    const out = panel(["Amoksisilin"]);
    expect(red(out)).toMatch(/<svg.*Alergi tercatat.*Amoksisilin/);
    expect(out).not.toContain("Jawaban");
  });
  it("only a \"no\": the recorded answer on a quiet line, no red", () => {
    const out = panel(["Tidak ada riwayat alergi obat"]);
    expect(out).toContain("Jawaban tercatat: Tidak ada riwayat alergi obat");
    expect(out).not.toMatch(/danger|destructive|Alergi tercatat/);
  });
  it("both kinds: the allergy in red, the \"no\" outside the red panel and never lost", () => {
    const out = panel(["Tidak ada riwayat alergi obat", "Lateks"]);
    expect(red(out)).toContain("Lateks");
    expect(red(out)).not.toContain("Tidak ada riwayat");
    expect(out).toContain("Jawaban lain yang tercatat: Tidak ada riwayat alergi obat");
  });
  it.each(["tidak tahu", "Tidak ada, kecuali lateks", "tidak ada alergi obat tetapi alergi udang", "lupa", "?", "belum ditanyakan", "Tidak yakin", "ada", "Tidak cocok penisilin", ""])(
    "free text that is not clearly a \"no\" stays red: %j", (value) => {
      expect(red(panel([value]))).toContain(`${value}</li>`);
    });
  it("a medicine named in the allergy is said beside it, only while it waits, and never as safe", () => {
    const note = "Gel Klindamisin 1% mungkin memicu alergi ini. Tanyakan ke dokter sebelum menyerahkan.";
    expect(panel(["Klindamisin, bengkak dan gatal"], true, "Gel Klindamisin 1%")).toContain(note);
    expect(panel(["Klindamisin, bengkak dan gatal"], false, "Gel Klindamisin 1%")).not.toContain("cocok dengan");
    expect(panel(["Klindamisin, bengkak dan gatal"], true, "Serum")).not.toContain("cocok dengan");
  });
  it("nothing recorded: says only that, and asks while the item still waits", () => {
    expect(panel([])).toContain("Tidak ada alergi yang tercatat. Tanyakan ke pasien sebelum menyerahkan.");
    expect(panel([], false)).toContain("Tidak ada alergi yang tercatat.</p>");
  });
});

it("batchText: number, amount with its unit, expiry", () => {
  expect(batchText([{ batch_id: "1", batch_no: "SRM-2026-01", expiry: "2027-12-23", quantity: 1 }, { batch_id: "2", batch_no: "B2", expiry: "2028-01-05", quantity: 0.5 }], "botol"))
    .toBe("SRM-2026-01 · 1 botol · kedaluwarsa 23 Des 2027; B2 · 0,5 botol · kedaluwarsa 5 Jan 2028");
});

it("Ringkasan Apotek: the waiting material returns with their number and the link", () => {
  const data = { home: "apotek", branch_id: null, today: "2026-12-23", to_prepare: 1, to_hand_over: 0, near_expiry: 1, vials_lapsed: 0, vials_due_24h: 0, po_received_today: 0,
    batches_held: { quarantined: 0, recalled: 0 }, returns_waiting: 4 } satisfies ApotekHome;
  const card = html(h(RoleHomeView, { data })).split("<section").find((x) => x.includes("kpi-pengembalian"))!;
  expect(card).toMatch(/Pengembalian bahan.*>4<.*href="\/apotek\/pengembalian"/);
});

it("Ringkasan Apotek: an answer without the returns (an older database function) says so, never NaN or 0", () => {
  const data = { home: "apotek", branch_id: null, today: "2026-12-23", to_prepare: 1, to_hand_over: 0, near_expiry: 1, vials_lapsed: 0, vials_due_24h: 0, po_received_today: 0,
    batches_held: { quarantined: 0, recalled: 0 } } satisfies ApotekHome;
  const out = html(h(RoleHomeView, { data }));
  expect(out.split("<section").find((x) => x.includes("kpi-pengembalian"))).toContain("Belum tersedia");
  expect(out).not.toMatch(/NaN|undefined/);
});

it("Lama Pakai: a dispensing without the days (an older database function) leaves the field empty", () => {
  const days = (d: number | null | undefined) => html(h(DaysForm, { ctx: { t: "t", b: "", r: "pharmacist" } as never, dispensing: "d", days: d as number | null, needed: false, prescribed: true })).replace(/name="key" value="[^"]*"/, "");
  expect(days(undefined)).toBe(days(null));
  expect(days(undefined)).not.toContain("undefined");
  expect(days(30)).toContain('value="30"');
});

it("etiket: a small sticker with the clinic, the patient, how to use it, external use and the use-by date", () => {
  const d = { id: "00000000-0000-7000-8000-00000000abcd", state: "prepared", queued_at: "2026-12-24T03:00:00Z", prepared_at: "2026-12-24T04:00:00Z", handed_at: null, patient: { name: "Sari Uji" }, birth_date: "1995-07-09",
    item: { name: "Tretinoin 0,05%", unit: "tube" }, quantity: 1, external_use: true, prescription: { id: "00000000-0000-7000-8000-000012345678", signa: "Oles tipis malam hari" }, compounding: null, batches: [],
    suggestion: [{ batch_no: "T-1", quantity: 1, expiry: "2027-12-31" }] } as never;
  const out = html(h(LabelPrint, { d, head: { clinic: "PT Uji", branch: "Kemang", address: "Jl. Uji 1", timezone: "Asia/Jakarta", pharmacist: "Apt. Uji" } })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const x of ["PT Uji", "Kemang, Jl. Uji 1", "Apoteker: Apt. Uji", "No. 12345678", "Sari Uji", "Tretinoin 0,05%, 1 tube", "Oles tipis malam hari", "OBAT LUAR, TIDAK UNTUK DIMINUM", "Kedaluwarsa"]) expect(out).toContain(x);
});

describe("today's storage temperature on the pharmacist's home", () => {
  const place = (id: string, active = true) => ({ id, name: id, kind: "fridge" as const, low: 2, high: 8, active });
  const entry = (place_id: string, slot: string, out_of_range = false, corrected = false, day = "2026-12-24") => ({ place_id, slot, out_of_range, corrected, performed_on: day }) as never;
  const o = (...entries: never[]) => ({ today: "2026-12-24", places: [place("a"), place("b"), place("c", false)], entries });
  it("before 14.00 only the morning reading is asked, after it also the evening one", () => {
    expect(coldState(o(entry("a", "morning")), 9)).toEqual({ missing: 1, out: 0 });
    expect(coldState(o(entry("a", "morning"), entry("b", "morning")), 9)).toEqual({ missing: 0, out: 0 });
    expect(coldState(o(entry("a", "morning"), entry("a", "evening"), entry("b", "morning")), 15)).toEqual({ missing: 1, out: 0 });
  });
  it("a reading outside its limits counts today only, and a corrected one does not count", () => {
    expect(coldState(o(entry("a", "morning", true), entry("b", "morning", true, true)), 9)).toEqual({ missing: 1, out: 1 });
    expect(coldState(o(entry("a", "morning", true, false, "2026-12-23")), 9)).toEqual({ missing: 2, out: 0 });
  });
});

describe("a row of Resep Berlanjut", () => {
  const row = (x: Partial<PickupRow>) => html(h("div", null, status({ early: false, blocker: null, pickup: null, normal_from: null, ...x } as PickupRow)));
  it("a paid item the pharmacist stopped is not offered as ready to take", () => {
    expect(row({ blocker: "refund_first" })).toContain("Uang dikembalikan dulu");
    expect(row({ blocker: "refund_first" })).not.toContain("Boleh diambil");
    expect(row({})).toContain("Boleh diambil");
  });
});
