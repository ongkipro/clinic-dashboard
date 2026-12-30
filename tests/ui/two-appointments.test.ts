// The screens of several appointments on one arrival (0368) and of packages without a next appointment (0376), drawn from fixtures.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../src/app/(app)/cek-online/today", () => ({ ChecksToday: () => null })); // reads of their own that arrive with the page
vi.mock("../../src/app/(app)/jadwal/permintaan-pasien/asked", async (o) => ({ ...(await o<object>()), AskedToday: () => null }));
vi.mock("next/navigation", async (o) => ({ ...(await o<object>()), useRouter: () => ({ refresh() {}, push() {}, replace() {} }), usePathname: () => "/hari-ini", useSearchParams: () => new URLSearchParams() }));
const load = vi.hoisted(() => ({ day: undefined as unknown, packs: undefined as unknown }));
vi.mock("../../src/app/(app)/hari-ini/data", async (o) => ({ ...(await o<object>()), loadHariIni: async () => load.day }));
vi.mock("../../src/app/(app)/kasir/paket-saldo/data", async (o) => ({ ...(await o<object>()), loadUnscheduled: async () => load.packs }));

const ctx = { t: "t", s: "s", r: "fo_cashier", b: "b" } as never;
// Suspense bodies are async: take the page's Body element out and await it.
async function draw(el: ReactElement<{ children: unknown }>) {
  let x: ReactElement<{ children: unknown }> = el;
  while (typeof x.type !== "function" || x.type.name !== "Body") x = x.props.children as typeof x;
  const html = renderToStaticMarkup(createElement("main", null, await (x.type as (p: unknown) => Promise<ReactElement>)(x.props)));
  expect(html.replace(/<[^>]+>/g, " ")).not.toMatch(/—|undefined|NaN|Invalid|Keranjang|Checkout|Pesanan|Pembeli|Pengiriman/);
  return html;
}
const at = (t: string) => new Date(`2026-12-24T${t}:00+07:00`);
const steps = { intake: "not_started", doctor: "not_started", selection: "not_started", consent: "not_started", payment: "not_started", preparation: "not_started", treatment: "not_started", dispensing: "not_started" };
const day = (open: boolean, joined = false) => {
  const one = { appointmentId: "a2", visitId: "v1", checkedInAt: at("09:50"), open, service: "Laser Wajah", startsAt: at("11:00"), deposit: true };
  const who = { patientId: "p1", patientName: "Dewi Lestari", patientMrn: "RM-000123" };
  return { kind: "ok", ctx, branches: [{ id: "b", name: "Cabang Tebet" }], branch: { id: "b", name: "Cabang Tebet" }, numbers: {}, facts: { visits: { v1: { patientId: "p1", purpose: null, service: "Facial Glow", servedAt: null, package: null } }, missing: {}, complaints: {} },
    same: { joinable: joined ? [] : [one], joined: joined ? [one] : [] }, links: {}, down: [], late: {}, sales: {}, undone: [], choosing: [], openPack: true,
    board: { now: at("10:30"), timezone: "Asia/Jakarta", today: "2026-12-24",
      visits: [{ id: "v1", kind: "booked", checkedInAt: at("09:50"), appointmentId: "a1", startsAt: at("10:00"), ...who, blocker: null, closedAt: open ? null : at("10:20"), ...steps }],
      arrivals: joined ? [] : [{ id: "a2", state: "booked", startsAt: at("11:00"), checkInFrom: at("09:00"), ...who, serviceName: "Laser Wajah" }] } };
};
const board = async (d: unknown) => {
  load.day = d;
  return draw((await import("../../src/app/(app)/hari-ini/page")).default({ searchParams: Promise.resolve({}) }) as never);
};

describe("Hari Ini, a second appointment of a patient who is here", () => {
  it("offers Gabungkan in place of Pasien Datang, and says so on the visit", async () => {
    const html = await board(day(true));
    expect(html).toContain("Sudah di klinik");
    expect(html).toContain("1 janji lain hari ini");
    expect(html).toContain("Gabungkan<");
    expect(html).not.toContain(">Pasien Datang<");
  });
  it("after a closed visit both are there: she may have come a second time", async () => {
    const html = await board(day(false));
    expect(html).toContain("Bila layanan ini sudah dikerjakan waktu itu, gabungkan.");
    expect(html).toContain(">Pasien Datang<");
  });
  it("joined: the visit names both services and offers nothing more", async () => {
    const html = await board(day(true, true));
    expect(html).toContain("Facial Glow + Laser Wajah");
    expect(html).not.toContain("Gabungkan<");
  });
});

// The board of the desk: another open bill of a patient (AU-front-4), a visit of an earlier day (AU-front-3), a visit closed before anything was done (0574).
describe("Hari Ini, what the desk has to act on", () => {
  const visit = (id: string, name: string, over: object = {}) => ({ id, kind: "walk_in", checkedInAt: at("09:50"), appointmentId: null, startsAt: null, patientId: `p-${id}`, patientName: name, patientMrn: `RM-${id}`, blocker: null, closedAt: null, ...steps, ...over });
  const busy = (bills: unknown[] = []) => { const d = day(true); return { ...d, facts: null, same: { joinable: [], joined: [] }, bills, board: { ...d.board, arrivals: [], visits: [
    visit("v1", "Dewi Lestari"), visit("v2", "Sari Kemarin", { checkedInAt: new Date("2026-12-23T15:00:00+07:00") }),
    visit("v3", "Rani Kemarin", { checkedInAt: new Date("2026-12-23T15:00:00+07:00"), closedAt: at("09:00") }), visit("v4", "Tia Pulang", { closedAt: at("10:00"), left: "long_wait" }) ] } }; };
  const view = async (d: unknown, tampilan?: string) => {
    load.day = d;
    return draw((await import("../../src/app/(app)/hari-ini/page")).default({ searchParams: Promise.resolve(tampilan ? { tampilan } : {}) }) as never);
  };
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  it("a package bill without a visit marks her row, opens that bill, and stands in Belum Bayar; the bill of her own visit makes no second mark", async () => {
    const owes = [{ id: "i1", patientId: "p-v1", visitId: null, owed: 500_000 }];
    const all = await view(busy(owes));
    expect(text(all)).toContain("Ada tagihan Rp500.000");
    const list = await view(busy(owes), "belum-bayar"), unpaid = text(list);
    expect(list).toContain('href="/kasir/i1"');
    expect(unpaid).toContain("Dewi Lestari");
    expect(unpaid).toContain("Semua tagihan terbuka cabang ini: 1 tagihan, Rp500.000");
    expect(text(await view(busy([{ ...owes[0], visitId: "v1" }])))).not.toContain("Ada tagihan");
    expect(text(await view(busy([owes[0], { ...owes[0], id: "i2", owed: 250_000 }])))).toContain("Ada tagihan Rp750.000");
  });
  it("the day card counts today only, also what was closed; the visit of yesterday stands in its own list under today's", async () => {
    const html = text(await view(busy()));
    expect(html).toContain("0 dari 1 kunjungan selesai");
    expect(html).toContain("1 sedang berjalan · 0 belum datang · 1 pulang sebelum dilayani");
    expect(html).toContain("1 dari hari sebelumnya belum ditutup");
    expect(html.indexOf("Belum ditutup dari hari sebelumnya")).toBeGreaterThan(html.indexOf("Dewi Lestari"));
    expect(html).toContain("Pulang sebelum dilayani, menunggu terlalu lama");
  });
});

describe("Belum Dijadwalkan", () => {
  const row = { id: "k1", patient: { id: "p1", name: "Dewi Lestari", mrn: "RM-000123" }, branch_id: "b", branch: "Cabang Tebet", name: "Paket Glow 5x", left: 3, last_on: null, last_day: "2027-06-01", due_on: "2026-12-20", due: true, not_started: true };
  const plan = { id: "c1", patient: row.patient, branch_id: "b", branch: "Cabang Tebet", title: "Program Flek", doctor: "dr. Uji", plan_item_id: "i1", item_id: "s1", service: "Laser Toning", stage: 1, left: 2, done: 1, qty: 3, due_on: "2026-12-20", due: true };
  const page = async (role: string, rows: unknown[] = [row], list?: string, counts?: { total?: number; due?: number; ending?: number }) => {
    const ending = counts?.ending ?? (rows as { due_on: string; last_day: string }[]).filter((x) => x.due_on > x.last_day).length;
    load.packs = { kind: "ok", ctx, role, total: counts?.total ?? rows.length, due: counts?.due ?? rows.length, ending, rows, plans: { running: 3, booked: 1, thinking: 1, total: 1, due: 1, rows: [plan] } };
    return draw((await import("../../src/app/(app)/kasir/paket-saldo/belum-dijadwalkan/page")).default({ searchParams: Promise.resolve(list ? { daftar: list } : {}) }) as never);
  };
  it("the plans of the doctors are the second list: how they stand, and the way to all sessions at once (0648)", async () => {
    const desk = await page("fo_cashier", [row], "rencana");
    expect(desk).toContain("3 rencana masih berjalan: 1 sudah punya janji, 1 belum dijadwalkan (1 sudah waktunya), 1 masih dipikirkan pasien.");
    expect(desk).toContain("/jadwal/rangkaian?cabang=b&amp;pasien=p1&amp;dari=plan_i1_s1");
    expect(desk).toContain("1 dari 3");
    expect(await page("bc", [row], "rencana")).not.toMatch(/\/jadwal\//);
    expect(await page("owner", [row], "rencana")).toContain("Cabang Tebet");
    expect(await page("fo_cashier")).toContain("?daftar=rencana");
  });
  it("leads the desk to Janji Baru with the patient, and the BC, who does not book, to the patient", async () => {
    const desk = await page("fo_cashier");
    expect(desk).toContain("/jadwal/rangkaian?cabang=b&amp;pasien=p1&amp;dari=package_k1"); // FF-8: three sessions left, planned together
    expect(await page("fo_cashier", [{ ...row, left: 1 }])).toContain("/jadwal/baru?cabang=b&amp;pasien=p1"); // the last one, on its own
    expect(desk).toContain("Belum mulai");
    const bc = await page("bc");
    expect(bc).not.toMatch(/\/jadwal\/(baru|rangkaian)/);
    expect(bc).toContain('href="/lead/tindak-lanjut"');
    expect(bc).not.toMatch(/Rp/);
  });
  it("a package that ends before its next session is due says so, and books no date past its end", async () => {
    const html = await page("manager", [{ ...row, due: false, last_day: "2026-12-30", due_on: "2027-01-14", not_started: false, last_on: "2026-12-15" }]);
    expect(html).toContain("Paket habis lebih dulu");
    expect(html).not.toContain("tanggal=2027-01-14");
  });
  it("says when every package has its next appointment", async () => {
    expect(await page("owner", [])).toContain("Semua paket yang masih punya sesi sudah punya janji berikutnya.");
  });
  it("reads the database total and ending count even when more rows exist than shown", async () => {
    const html = await page("owner", [row], undefined, { total: 243, due: 120, ending: 31 });
    expect(html).toContain("31 habis sebelum sesi berikutnya");
    expect(html).toContain("Menampilkan 1 dari 243 paket");
  });
});
