// The day of a page is the day at the branch, also in the evening after 17.00 UTC (00.00 WIB) and in a branch of WITA: the expiry of a cosmetic against
// its days of use, the hours on Siapkan and Rincian Penyerahan, and the six months after isotretinoin beside the plan and in the room. Markup only; the readers stand in.
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RoomNotes } from "../../src/modules/safety/delegation";

const io = vi.hoisted(() => ({ tz: "Asia/Jakarta", one: null as unknown, prep: null as unknown, notes: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/app/(app)/active-zone", () => ({ activeZone: async () => io.tz }));
vi.mock("../../src/app/(app)/apotek/data", () => ({ loadDispensing: async () => io.one, loadPrep: async () => io.prep }));
vi.mock("../../src/app/(app)/ruang/intervals", () => ({ loadIntervals: async () => null, pairText: () => "" }));
vi.mock("../../src/app/(app)/ruang/room-notes", async (orig) => ({ ...(await orig<object>()), loadNotes: async () => io.notes }));

const { default: Serahkan } = await import("../../src/app/(app)/apotek/serahkan/[id]/page");
const { default: Siapkan } = await import("../../src/app/(app)/apotek/siapkan/page");
const { PlanAdvice } = await import("../../src/app/(app)/pemeriksaan/plan-advice");
const { Advice } = await import("../../src/app/(app)/ruang/room-notes");

type Body = { props: { children: { type: (p: unknown) => Promise<React.ReactElement>; props: unknown } } }; // the Suspense of the page
const draw = async (Page: (p: never) => unknown) => {
  const inside = (Page({ params: Promise.resolve({ id: "1" }) } as never) as { props: { children: Body | Body[] } }).props.children;
  const { type, props } = [inside].flat()[0].props.children;
  return html(await type(props)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
};
const at = (iso: string, tz = "Asia/Jakarta") => { vi.setSystemTime(new Date(iso)); io.tz = tz; };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

const ctx = { t: "t", b: "b", r: "pharmacist", s: "s" };
const patient = { visit_id: "v", patient_id: null, name: "Pasien Uji", mrn: null, checked_in_at: "2026-12-24T16:20:00Z", payment: "done" };
const row = { id: "1", state: "prepared", queued_at: "2026-12-24T16:20:00Z", prepared_at: "2026-12-24T16:25:00Z", handed_at: null, source: "counter", has_visit: false, patient, item: { stock_item_id: "i", name: "Serum", code: "S", unit: "botol" }, quantity: 1, external_use: false, declined: null, release: null,
  group: "cosmetic", supply_days: 30, part: 1, days_needed: false, checks_needed: [], compounded: false, blocker: null, depot: null, label: { kind: "outer", print_count: 1, last_printed_at: "2026-12-24T16:30:00Z" },
  suggestion: [{ batch_id: "x", batch_no: "B1", expiry: "2027-01-23", quantity: 1 }], batches: [] };
const one = { ...row, birth_date: null, cautions: [], allergy_history: "asked", class: null, sipa: null, sipa_stops: false, receiver: null, prescription: null, compounding: null, compounding_old: false, splits: [], checks: null };

it("a cosmetic that ends before its days of use is said from the first minute of the day at the branch", async () => {
  io.one = { kind: "ok", ctx, d: one, release: null, depots: [], others: [], label: { clinic: "PT Uji", branch: "Uji", address: null, timezone: "Asia/Makassar", pharmacist: "Apt. Uji" }, storage: null };
  at("2026-12-24T16:30:00Z"); // 23.30 WIB on the 24th: 30 days end on 23 January, as the batch does
  expect(await draw(Serahkan)).not.toContain("kedaluwarsa sebelum 30 hari");
  at("2026-12-24T17:30:00Z"); // 00.30 WIB on the 25th
  expect(await draw(Serahkan)).toContain("kedaluwarsa sebelum 30 hari");
  at("2026-12-24T16:30:00Z", "Asia/Makassar"); // 00.30 WITA on the 25th
  const wita = await draw(Serahkan);
  expect(wita).toContain("kedaluwarsa sebelum 30 hari");
  expect(wita).toContain("terakhir 25 Des 2026, 00.30 WITA");
  expect(wita).toMatch(/No\. \w+ · 25 Des 2026/); // on the etiket too
});

it("Siapkan says the hour and the day of the branch", async () => {
  io.prep = { kind: "ok", ctx, list: { now: "2026-12-24T23:00:00Z", branch_name: "Uji", treatments: [], products: [{ ...row, state: "queued", has_visit: true }], unsigned: [], stock_items: [], depots: [] }, requests: [], refills: [], issued: [], coming: {} };
  at("2026-12-24T23:00:00Z", "Asia/Makassar");
  expect(await draw(Siapkan)).toContain("datang 00.20"); // the same day in WITA
  at("2026-12-24T23:00:00Z");
  expect(await draw(Siapkan)).toContain("datang 24 Des 2026"); // yesterday in WIB
});

it("AU-goods-7: a visit of an earlier day stands in its own group under today's; treatments without materials wait behind one closed line", async () => {
  const p = (id: string, name: string, checked_in_at: string) => ({ ...patient, visit_id: id, name, checked_in_at });
  const today = p("v2", "Pasien Hari Ini", "2026-12-25T02:00:00Z");
  const product = { ...row, state: "queued", has_visit: true };
  io.prep = { kind: "ok", ctx, list: { now: "2026-12-25T03:00:00Z", branch_name: "Uji", products: [{ ...product, patient: p("v1", "Pasien Kemarin", "2026-12-24T02:00:00Z") }, { ...product, id: "2", patient: today }],
    treatments: [{ selection_item_id: "t", patient: today, name: "Facial Polos", catalog_version_id: "c", quantity: 1, room_depot: null, request: null, lines: [], blocker: "no_recipe" }], unsigned: [], stock_items: [], depots: [] }, requests: [], refills: [], issued: [], coming: {} };
  at("2026-12-25T03:00:00Z");
  const t = await draw(Siapkan);
  expect(t).toMatch(/Pasien Hari Ini.*Kunjungan hari sebelumnya \(1\).*Pasien Kemarin.*Tindakan tanpa daftar bahan.*Lihat 1 tindakan/);
  io.prep = { ...(io.prep as object), list: { ...(io.prep as { list: object }).list, products: [], treatments: [] } };
  const none = await draw(Siapkan);
  expect(none).toContain("Belum ada yang perlu disiapkan di Uji.");
  expect(none).not.toMatch(/Kunjungan hari sebelumnya|Tindakan tanpa daftar bahan/);
});

it("NH-13: an unsigned prescription names its medicines, so it is not taken for the row that can be prepared", async () => {
  io.prep = { kind: "ok", ctx, list: { now: "2026-12-24T23:00:00Z", branch_name: "Uji", treatments: [], products: [], unsigned: [{ prescription_id: "rx", patient, prescriber: "dr. Ayu", items: 2, blocker: "prescription_unsigned" }], stock_items: [], depots: [] }, unsigned: { rx: ["Krim Tretinoin", "Salep Mupirosin"] }, requests: [], refills: [], issued: [], coming: {} };
  at("2026-12-24T23:00:00Z");
  expect(await draw(Siapkan)).toContain("Resep belum ditandatangani: Krim Tretinoin, Salep Mupirosin");
  io.prep = { ...(io.prep as object), unsigned: {} }; // a name that could not be read: the count, as before
  expect(await draw(Siapkan)).toContain("Resep belum ditandatangani: 2 obat");
  // two prescriptions of one patient: one sum, and what has a name stands before the number of the others
  const prep = io.prep as { list: { unsigned: object[] } };
  const two = { ...prep, list: { ...prep.list, unsigned: [prep.list.unsigned[0], { ...prep.list.unsigned[0], prescription_id: "rx2", items: 1 }] } };
  io.prep = two;
  expect(await draw(Siapkan)).toMatch(/Resep belum ditandatangani: 3 obat(?! lain)/);
  io.prep = { ...two, unsigned: { rx2: ["Krim Tretinoin"] } };
  expect(await draw(Siapkan)).toContain("Resep belum ditandatangani: Krim Tretinoin, 2 obat lain");
});

it("S-apotek-11: what has no stock stands in a group of its own under what can be prepared", async () => {
  const p = (id: string, name: string) => ({ ...patient, visit_id: id, name, checked_in_at: "2026-12-25T02:00:00Z" });
  const product = { ...row, state: "queued", has_visit: true };
  io.prep = { kind: "ok", ctx, list: { now: "2026-12-25T03:00:00Z", branch_name: "Uji", products: [{ ...product, patient: p("v1", "Pasien Kosong"), blocker: "stock_unavailable", suggestion: null }, { ...product, id: "2", patient: p("v2", "Pasien Siap") }], treatments: [], unsigned: [], stock_items: [], depots: [] }, requests: [], refills: [], issued: [], coming: {} };
  at("2026-12-25T03:00:00Z");
  expect(await draw(Siapkan)).toMatch(/Bisa disiapkan \(1\).*Pasien Siap.*Belum bisa disiapkan \(1\).*Pasien Kosong/);
});

it("the line about isotretinoin ends on the day at the branch, beside the plan and in the room", async () => {
  io.notes = { rescue: null, advice: { pregnancy: [], answers: { isotretinoin: { a: "yes", last: "2026-06-25" } } }, hold: false, away: [], devices: [],
    items: [{ plan_item_id: "i", category: "microneedling", uses_device: false, confirmed: null, delegations: [], lines: [], previous: [] }] };
  const both = async (iso: string, tz: string) => {
    at(iso, tz);
    const plan = await PlanAdvice({ visit: "v", items: [{ id: "i", name: "Microneedling" }] });
    return [html(plan ?? h("p")), html(h(Advice, { notes: io.notes as RoomNotes, item: "i", now: iso, tz }))].map((x) => x.includes("Isotretinoin"));
  };
  expect(await both("2026-12-24T16:30:00Z", "Asia/Jakarta")).toEqual([true, true]);
  expect(await both("2026-12-24T17:30:00Z", "Asia/Jakarta")).toEqual([false, false]);
  expect(await both("2026-12-24T16:30:00Z", "Asia/Makassar")).toEqual([false, false]);
});
