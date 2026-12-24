// The screens of several appointments on one arrival (0368) and of packages without a next appointment (0376), drawn from fixtures.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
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
  return { kind: "ok", ctx, branches: [{ id: "b", name: "Cabang Tebet" }], branch: { id: "b", name: "Cabang Tebet" }, numbers: {}, facts: { visits: { v1: { patientId: "p1", purpose: null, service: "Facial Glow", servedAt: null, package: null } }, missing: {} },
    same: { joinable: joined ? [] : [one], joined: joined ? [one] : [] }, late: {}, sales: {}, undone: [], choosing: [], openPack: true,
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

describe("Belum Dijadwalkan", () => {
  const row = { id: "k1", patient: { id: "p1", name: "Dewi Lestari", mrn: "RM-000123" }, branch_id: "b", branch: "Cabang Tebet", name: "Paket Glow 5x", left: 3, last_on: null, last_day: "2027-06-01", due_on: "2026-12-20", due: true, not_started: true };
  const page = async (role: string, rows: unknown[] = [row]) => {
    load.packs = { kind: "ok", ctx, role, total: rows.length, due: rows.length, rows };
    return draw((await import("../../src/app/(app)/kasir/paket-saldo/belum-dijadwalkan/page")).default() as never);
  };
  it("leads the desk to Janji Baru with the patient, and the BC, who does not book, to the patient", async () => {
    const desk = await page("fo_cashier");
    expect(desk).toContain("/jadwal/baru?cabang=b&amp;pasien=p1");
    expect(desk).toContain("Belum mulai");
    const bc = await page("bc");
    expect(bc).not.toContain("/jadwal/baru");
    expect(bc).toContain('href="/lead/tindak-lanjut"');
    expect(bc).not.toMatch(/Rp/);
  });
  it("a package that ends before its next session is due says so, and books no date past its end", async () => {
    const html = await page("manager", [{ ...row, due: false, last_day: "2026-12-30", due_on: "2027-01-14", not_started: false, last_on: "2026-12-15" }]);
    expect(html).toContain("Habis lebih dulu");
    expect(html).not.toContain("tanggal=2027-01-14");
  });
  it("says when every package has its next appointment", async () => {
    expect(await page("owner", [])).toContain("Semua paket yang masih punya sesi sudah punya janji berikutnya.");
  });
});
