// The screens of P18 (Perpanjang Paket, Akan Berakhir, Koreksi Sesi Paket) drawn from fixtures: each person sees the one form that is theirs, a
// page without a form says why, and the copy keeps the house rules. With RENDER_OUT=<dir> the HTML is written there for a picture.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PackageExtensionPage } from "../../src/modules/packages/extension";
import type { SessionReversalPage } from "../../src/modules/packages/reversal";

vi.mock("server-only", () => ({}));
vi.mock("../../src/app/(app)/active-zone", () => ({ activeZone: async () => "Asia/Jakarta" })); // the zone of the request, which a test has not
const load = vi.hoisted(() => ({ reversal: undefined as unknown, extension: undefined as unknown, expiring: undefined as unknown, waiting: undefined as unknown }));
vi.mock("../../src/app/(app)/kasir/paket-saldo/koreksi-sesi/data", async (o) => ({ ...(await o<object>()), loadReversal: async () => load.reversal, loadReversals: async () => load.waiting }));
vi.mock("../../src/app/(app)/kasir/paket-saldo/data", async (o) => ({ ...(await o<object>()), loadExtension: async () => load.extension, loadExpiring: async () => load.expiring }));

const ctx = { t: "t", s: "s", r: "owner", b: "b" } as never;
const patient = { id: "p1", name: "Dewi Lestari", mrn: "RM-000123" };
const session = (o: Partial<SessionReversalPage>): SessionReversalPage => ({
  session_id: "s1", seq: 2, state: "redeemed", value: 1_000_000, redeemed_at: "2026-12-20T03:15:00Z", visit_id: "v1", service: "Facial Paket", branch: "Cabang Tebet",
  package: { id: "k1", state: "active", name: "Paket Glow 5x" }, owner_patient_id: "p1", patient, performer: "dr. Rani", blocked: null,
  can_request: false, can_answer: false, can_decide: false,
  materials: [{ line_id: "m1", name: "Serum Ampul", unit: "ampul", batch_no: "B-01", quantity: 5, unopened: 0, recounted: false }], request: null, ...o,
});
const request = (o: object = {}) => ({ id: "r1", state: "requested", reason: "Yang datang RM-000456, namanya sama", at: "2026-12-21T02:00:00Z", by: "Rina", by_role: "fo_cashier", answer: null, answered_at: null,
  answered_by: null, answered_as: null, decision: null, decided_at: null, decided_by: null, amount: null, to: null, ...o }) as SessionReversalPage["request"];
const answered = { state: "confirmed", answer: "Saya merawat pasien lain pada jam itu", answered_at: "2026-12-21T04:00:00Z", answered_by: "dr. Rani", answered_as: "doctor" };
const ext = (o: Partial<PackageExtensionPage>): PackageExtensionPage => ({
  id: "k1", state: "active", name: "Paket Glow 5x", patient_ref: patient, sold_branch: { id: "b1", name: "Cabang Tebet" }, sold_on: "2026-01-05", last_day: "2027-01-04", today: "2026-12-24", ended: false,
  own_branch: true, restored_from_id: null, patient: { available: true, limit: 90, used: false }, clinic: { available: true },
  medical: { available: true, until: "2029-01-04", doctors: [{ id: "d1", name: "dr. Rani" }] }, restore: { available: false, sessions: 0, value: 0, closed_sessions: 0, taxed: false, package_id: null },
  history: [{ id: "h1", kind: "clinic", days: 3, lost_from: "2026-11-02", lost_until: "2026-11-04", old_last_day: "2027-01-01", new_last_day: "2027-01-04", amount: null, reason: "Alat rusak", at: "2026-11-05T03:00:00Z", by: "Budi", by_role: "manager", doctor: null }], ...o,
});
// Suspense bodies are async: take the page's Body element out and await it.
async function draw(name: string, el: ReactElement | Promise<ReactElement>) {
  const html = renderToStaticMarkup(createElement("main", { className: "grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4" }, await el));
  if (process.env.RENDER_OUT) { mkdirSync(process.env.RENDER_OUT, { recursive: true }); writeFileSync(join(process.env.RENDER_OUT, `${name}.html`), html); }
  const text = html.replace(/<[^>]+>/g, " ");
  expect(text, name).not.toMatch(/—|undefined|NaN|Invalid|Keranjang|Checkout|Pesanan|Pembeli|Pengiriman/);
  return html;
}
type Page = { default: (p: never) => ReactElement<{ children: ReactElement<{ children: ReactElement }> }> };
async function body(mod: Page, props: object = {}) {
  const el = mod.default(props as never).props.children.props.children as ReactElement;
  return (el.type as (p: unknown) => Promise<ReactElement>)(el.props);
}
const view = async (name: string, side: "kasir" | "ruang", role: string, x: SessionReversalPage) => {
  const { ReversalView } = await import("../../src/app/(app)/kasir/paket-saldo/koreksi-sesi/view");
  load.reversal = { kind: "ok", ctx, role, x };
  return draw(name, ReversalView({ side, session: "s1", back: { label: "Kembali", href: "/kasir/paket-saldo" } }) as Promise<ReactElement>);
};
const FORMS = ["Minta koreksi sesi", "Jawab permintaan koreksi", "Putuskan koreksi sesi"];
const forms = (html: string) => FORMS.filter((f) => html.includes(`aria-label="${f}"`));

describe("Koreksi Sesi Paket", () => {
  it("each step shows one form, to the person whose turn it is", async () => {
    expect(forms(await view("minta", "kasir", "fo_cashier", session({ can_request: true })))).toEqual([FORMS[0]]);
    expect(forms(await view("jawab", "ruang", "doctor", session({ can_answer: true, request: request() })))).toEqual([FORMS[1]]);
    const decide = await view("putus", "kasir", "owner", session({ can_decide: true, request: request(answered), materials: [{ line_id: "m1", name: "Serum Ampul", unit: "ampul", batch_no: "B-01", quantity: 5, unopened: 2, recounted: false }] }));
    expect(forms(decide)).toEqual([FORMS[2]]);
    expect(decide).toContain("Bahan yang kembali ke stok: Serum Ampul 2 ampul.");
    expect(decide).toContain("Satu sesi pengganti kembali ke paket pasien.");
    const counted = await view("putus-opname", "kasir", "owner", session({ can_decide: true, request: request(answered), materials: [{ line_id: "m1", name: "Serum Ampul", unit: "ampul", batch_no: "B-01", quantity: 5, unopened: 2, recounted: true }] }));
    expect(counted).toContain("Tidak ada bahan yang ditambahkan ke stok.");
    expect(counted).toContain("Serum Ampul 2 ampul sudah ikut terhitung saat opname");
    // the treatment room reads no price
    expect(await view("jawab-harga", "ruang", "nurse", session({ can_answer: true, value: null, request: request() }))).not.toMatch(/>Nilai<|Rp/);
  });
  it("without a form the page says who is next, why not, or what happened", async () => {
    const wait = await view("tunggu", "kasir", "fo_cashier", session({ request: request() }));
    expect(forms(wait)).toEqual([]);
    expect(wait).toContain("Menunggu jawaban dr. Rani");
    expect(await view("ppn", "kasir", "fo_cashier", session({ blocked: "taxed" }))).toContain("kena PPN");
    const done = await view("selesai", "ruang", "doctor", session({ state: "reversed", blocked: "not_counted", request: request({ ...answered, state: "approved", decided_at: "2026-12-21T06:00:00Z", decided_by: "Owner", amount: 1_000_000, to: "balance" }) }));
    expect(done).toContain("Nilai sesi sudah masuk saldo pasien.");
    expect(done).toContain('href="/pemeriksaan/v1"');
  });
  it("the waiting card leads each side to its own page and is absent when nothing waits", async () => {
    const { ReversalsWaiting } = await import("../../src/app/(app)/kasir/paket-saldo/koreksi-sesi/list");
    const rows = [{ id: "r1", session_id: "s1", state: "requested", at: "2026-12-21T02:00:00Z", patient, package: "Paket Glow 5x", service: "Facial Paket", redeemed_at: "2026-12-20T03:15:00Z", branch: "Cabang Tebet" }];
    load.waiting = { role: "nurse", rows };
    expect(await draw("kartu", ReversalsWaiting() as Promise<ReactElement>)).toContain('href="/permintaan/koreksi-sesi/s1"');
    load.waiting = { role: "owner", rows };
    expect(await draw("kartu-owner", ReversalsWaiting() as Promise<ReactElement>)).toContain('href="/kasir/paket-saldo/koreksi-sesi/s1"');
    load.waiting = { role: "owner", rows: [] };
    expect(await ReversalsWaiting()).toBeNull();
  });
});

describe("Perpanjang Paket and Akan Berakhir", () => {
  const page = async (name: string, role: string, x: PackageExtensionPage) => {
    load.extension = { kind: "ok", ctx, role, x };
    return draw(name, body((await import("../../src/app/(app)/kasir/paket-saldo/[patientId]/perpanjang/[packageId]/page")) as never, { params: Promise.resolve({ patientId: "p1", packageId: "k1" }) }));
  };
  it("extends an open package, restores an expired one, and otherwise says why neither", async () => {
    const open = await page("perpanjang", "owner", ext({}));
    expect(open).toContain('aria-label="Perpanjang paket"');
    expect(open).toContain("Paling lama 90 hari, satu kali untuk satu paket.");
    expect(open).not.toContain('aria-label="Pulihkan sesi"');
    const no = { patient: { available: false, limit: 90, used: true }, clinic: { available: false }, medical: { available: false, until: "2029-01-04", doctors: [] } };
    const gone = await page("pulihkan", "manager", ext({ ...no, state: "expired", ended: true, restore: { available: true, sessions: 3, value: 3_000_000, closed_sessions: 5, taxed: false, package_id: null } }));
    expect(gone).toContain("Pulihkan 3 Sesi");
    expect(gone).toContain("Sebagian saldo sudah dipakai");
    // the days lost end with the package's last day at the latest, and no doctor is chosen in advance
    expect(gone).toContain("Paling akhir 4 Jan 2027.");
    const doctor = await page("dokter", "owner", ext({ patient: { available: false, limit: 90, used: true }, clinic: { available: false } }));
    expect(doctor).toContain("Pilih dokter");
    expect(doctor).not.toMatch(/name="doctor"[^>]*value="d1"/);
    expect(await page("habis", "manager", ext({ ...no, state: "expired", ended: true }))).toContain("Semua sesi paket ini sudah terpakai");
    const other = await page("cabang-lain", "manager", ext({ ...no, own_branch: false }));
    expect(other).not.toContain("<form");
    expect(other).toContain("Manajer cabang itu atau Owner yang dapat memperpanjang.");
  });
  it("lists the packages about to end with their last day", async () => {
    load.expiring = { kind: "ok", ctx, role: "owner", days: 14, rows: [{ id: "k1", patient, name: "Paket Glow 5x", branch: "Cabang Tebet", last_day: "2026-12-31", left: 2, extended: false }] };
    expect(await draw("akan-berakhir", body((await import("../../src/app/(app)/kasir/paket-saldo/akan-berakhir/page")) as never))).toContain("31 Des 2026");
  });
});
