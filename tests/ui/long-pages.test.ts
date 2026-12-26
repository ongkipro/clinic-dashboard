// Pages that grow with a busy day (A-staff-1, A-staff-3): 25 rows of a list on a page while counts and sums say all of them, page 2 keeps what was
// chosen, and what is folded says how much it holds. The readers are stood in for; the rows of the reports and of their file against PostgreSQL are
// tests/reporting/reports.test.ts, heights in a browser are not measured here.
import { createElement as h } from "react";
import { renderToReadableStream } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ kas: null as unknown, utang: null as unknown, recap: null as unknown, access: null as unknown, board: null as unknown, queue: null as unknown, mine: {} as object, done: {} as object }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("../../src/app/(app)/active-zone", () => ({ activeZone: async () => "Asia/Jakarta" }));
vi.mock("../../src/app/(app)/keuangan/kas-kecil/data", () => ({ READERS: ["finance"], loadKas: async () => io.kas }));
vi.mock("../../src/app/(app)/pembelian/data", async (o) => ({ ...(await o<object>()), loadPayables: async () => io.utang }));
vi.mock("../../src/app/(app)/kasir/tutup/data", async (o) => ({ ...(await o<object>()), loadRecap: async () => io.recap }));
vi.mock("../../src/modules/org/staff/page-data", () => ({ loadAccessPage: async () => io.access }));
vi.mock("../../src/modules/org/staff/actions", () => ({ assignRoleAction: vi.fn(), cancelInviteAction: vi.fn(), decideRoleRequestAction: vi.fn(), dutyAction: vi.fn(), endMembershipAction: vi.fn(), inviteAction: vi.fn(), removeRoleAction: vi.fn(), revokeSessionAction: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => ({}), requestContext: async () => ({ kind: "ok", active: { context: { tenantId: "t", actingRole: "therapist", staffId: "s" } } }) }));
vi.mock("../../src/db/rls/context", async (o) => ({ ...(await o<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => Promise<unknown>) => fn({ query: async (sql: string) => ({ rows: [{ r: /treatments/.test(sql) ? io.done : io.mine }] }) }) }));
vi.mock("../../src/app/(app)/cek-online/today", () => ({ ChecksToday: () => null }));
vi.mock("../../src/app/(app)/jadwal/permintaan-pasien/asked", async (o) => ({ ...(await o<object>()), AskedToday: () => null }));
vi.mock("../../src/app/(app)/permintaan/waiting", () => ({ RequestsWaiting: () => null }));
vi.mock("../../src/app/(app)/hari-ini/data", () => ({ BOARD: ["fo_cashier"], loadHariIni: async () => io.board }));
vi.mock("../../src/app/(app)/antrean/data", () => ({ DISPLAY: ["manager"], REGISTRARS: ["fo_cashier"], loadAntrean: async () => io.queue }));

import { MutasiView } from "../../src/app/(app)/keuangan/mutasi/view";
import { STEP_COLUMNS } from "../../src/modules/visits/visits";

type Q = Record<string, string>;
const draw = async (el: React.ReactElement) => {
  const s = await renderToReadableStream(el, { onError: (e) => { throw e; } });
  await s.allReady;
  return (await new Response(s).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "").replace(/&amp;/g, "&");
};
const page = async (mod: Promise<{ default: unknown }>, q: Q = {}) => draw((await mod as { default: (p: unknown) => React.ReactElement }).default({ searchParams: Promise.resolve(q) }));
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
/** The body rows of the table with this caption. */
const rows = (out: string, caption: string) => {
  const t = [...out.matchAll(/<table[\s\S]*?<\/table>/g)].map((m) => m[0]).find((x) => x.includes(`>${caption}<`) || x.includes(`"${caption}"`));
  expect(t, caption).toBeTruthy();
  return t!.split("<tbody")[1].split("<tr").length - 1;
};
/** The details whose summary has these words, up to its end; none of the ones asked for holds another. */
const fold = (out: string, words: string) => {
  const d = out.split("<details").slice(1).map((x) => x.split("</details>")[0]).find((x) => text(`<x ${x.split("</summary>")[0]}`).includes(words));
  expect(d, words).toBeTruthy();
  return { open: /^[^>]*\sopen/.test(d!), body: d! };
};
const hrefs = (out: string, key: string, n = 2) => [...out.matchAll(/href="([^"]*)"/g)].map((m) => m[1]).filter((x) => new RegExp(`[?&]${key}=${n}\\b`).test(x));
const of = <T,>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const B1 = { id: id(1), name: "Kemang" }, B2 = { id: id(2), name: "Bandung" };

beforeEach(() => { io.mine = {}; io.done = {}; });

describe("Mutasi Pembayaran", () => {
  const data = { from: "2026-12-02", to: "2026-12-20", branchId: B1.id, total: 600_000, byMethod: [{ dim: "cash", amount: 600_000 }], byBranch: [{ branchId: B1.id, branchName: B1.name, amount: 600_000 }], branches: [B1, B2],
    rows: of(60, (i) => ({ day: "2026-12-05", dim: "cash", sourceKind: "payment", sourceId: id(100 + i), sourceRef: `INV-${i}`, branchId: B1.id, branchName: B1.name, amount: 10_000, href: null })) };
  const desk = { rows: of(30, (i) => ({ id: id(500 + i), branch_id: B1.id, method: "qris", day: "2026-12-05", gross: 1000, received: 990, fee: 10, reference: `STL-${i}`, reversed_at: null, reverse_reason: null, reversed_by: null, locked: false })), open: [] };
  const view = (o: object = {}) => draw(h(MutasiView, { data, today: "2026-12-26", settlement: { ctx: { t: "t", r: "finance", b: "" }, desk }, narrow: { method: "cash", machine: null, receipt: null }, ...o } as never));
  it("25 of 60 transactions; the number and the sum are of all 60; page 2 keeps period, branch and method", async () => {
    const out = await view();
    expect(rows(out, "Rincian transaksi")).toBe(25);
    expect(text(out)).toMatch(/Total yang tampil Rp600\.000/);
    expect(text(out)).toMatch(/Jumlah transaksi 60 /);
    const next = hrefs(out, "hal")[0];
    for (const x of ["dari=2026-12-02", "sampai=2026-12-20", `cabang=${B1.id}`, "metode=cash", "hal=2"]) expect(next).toContain(x);
    expect(rows(await view({ hal: "3" }), "Rincian transaksi")).toBe(10);
  });
  it("recorded payouts are closed under their number; a page of them is open, and back on page 1 still open", async () => {
    const shut = fold(await view(), "Pencairan yang sudah dicatat");
    expect(shut.open).toBe(false);
    expect(text(`<x ${shut.body}`)).toContain("30");
    const two = await view({ hal: "2", cair: "2" });
    expect(fold(two, "Pencairan yang sudah dicatat").open).toBe(true);
    expect(rows(two, "Pencairan dari penyedia pembayaran")).toBe(5);
    const back = hrefs(two, "cair", 1).find((x) => x.endsWith("#pencairan"));
    expect(back).toContain("hal=2");
    expect(back).toContain("metode=cash");
  });
});

describe("Kas Kecil", () => {
  const branch = (b: { id: string; name: string }, book: number) => ({ ...b, start: { amount: 0, at: "2026-12-01T00:00:00Z" }, book, transit: 5000, last_count: null, drawers: [], pending: null });
  const kas = (branchId: string | null) => ({ kind: "ok", ctx: { t: "t", r: "finance", b: "" }, today: "2026-12-26", menu: [B1, B2], f: { from: "2026-12-02", to: "2026-12-20", branch: branchId }, d: { role: "finance", staff_id: "s", can_write: false,
    branches: branchId ? [branch(B1, 700_000)] : [branch(B1, 700_000), branch(B2, 300_000)],
    rows: of(60, (i) => ({ branch_id: B1.id, day: "2026-12-05", at: "2026-12-05T02:00:00Z", term: "expense", amount: -1000, source_kind: "expense", source_id: id(100 + i), label: `Biaya ${i}` })),
    moves: of(30, (i) => ({ id: id(300 + i), branch_id: B1.id, from: "petty", to: "bank", amount: 1000, day: "2026-12-05", at: "2026-12-05T02:00:00Z", reference: null, note: null, has_receipt: false, shift_id: null, reversal_of: null, reversed: false, by: "Fina", received_by: null, drawer_of: null })),
    counts: [] } });
  const at = (q: Q = {}) => page(import("../../src/app/(app)/keuangan/kas-kecil/page"), q);
  it("25 of 60 rows; the balance is the ledger's; page 2 keeps branch and period", async () => {
    io.kas = kas(B1.id);
    const out = await at();
    expect(rows(out, "Uang masuk dan keluar")).toBe(25);
    expect(text(out)).toContain("Baris 1 sampai 25 dari 60");
    expect(text(out)).toContain("Saldo kas kecil Rp700.000");
    const next = hrefs(out, "hal")[0];
    for (const x of [`cabang=${B1.id}`, "dari=2026-12-02", "sampai=2026-12-20", "hal=2"]) expect(next).toContain(x);
    io.kas = kas(null);
    expect(text(await at({ hal: "3" }))).toContain("Rp1.000.000"); // both branches, on the last page too
  });
  it("moved money is closed under its number until a page of it is asked for", async () => {
    io.kas = kas(B1.id);
    expect(text(await at())).toContain("Pemindahan uang (30)");
    expect(fold(await at(), "Lihat pemindahan uang").open).toBe(false);
    expect(fold(await at({ pindah: "2" }), "Lihat pemindahan uang").open).toBe(true);
  });
});

describe("Utang Pemasok", () => {
  const S = (i: number) => ({ supplier_id: id(40 + i), supplier_name: `Pemasok ${i}`, branch_id: B1.id });
  const ov = { today: "2026-12-26", expected_credits: [], written_off: [], credit_refunds: [],
    invoices: of(40, (i) => ({ id: id(100 + i), number: `F-${i}`, state: "open", total: 1000, outstanding: 1000, due_date: "2026-12-30", overdue: false, blocked: null, ...S(0) })),
    uninvoiced: of(30, (i) => ({ receipt_id: id(200 + i), item: `Barang ${i}`, batch_no: "B", received_at: "2026-12-05T02:00:00Z", quantity: 1, unit: "pcs", grni: 100, ...S(0) })),
    credit_notes: of(30, (i) => ({ id: id(300 + i), number: `CN-${i}`, amount: 500, available: i < 2 || i > 27 ? 500 : 0, state: "live", ...S(0) })),
    payments: of(28, (i) => ({ id: id(400 + i), amount: 700, unallocated: 0, state: "live", method: "bank_transfer", paid_on: "2026-12-05", reference: null, allocations: [], ...S(0) })),
    balances: of(26, (i) => ({ ...S(i), open_payable: 1, unallocated_payments: 0, available_credits: 0 })) };
  beforeEach(() => { io.utang = { kind: "ok", ctx: { t: "t", r: "finance", b: "" }, p: { role: "finance", money: true, can_pay: false, can_invoice: false, branches: [B1, B2], active_branch_id: null }, branch: B1, all: false, ov, found: null }; });
  const around = (q: Q = {}) => page(import("../../src/app/(app)/pembelian/utang/page"), q);
  it("the invoices come 25 to a page, the figures count all 40", async () => {
    const out = await page(import("../../src/app/(app)/pembelian/utang/@daftar/page"), { cabang: B1.id });
    expect(rows(out, "Faktur pemasok")).toBe(25);
    expect(text(out)).toContain("Belum dibayar Rp40.000");
    expect(text(out)).toContain("40 faktur");
    expect(hrefs(out, "hal")[0]).toContain(`cabang=${B1.id}`);
  });
  it("each list around them has its own page; headings count all, and what can still be used stands beside the closed lists", async () => {
    const out = await around({ cabang: B1.id, hal: "2" }), t = text(out);
    for (const x of ["Belum difakturkan (30)", "Nota kredit (30)", "Saldo per pemasok (26)", "Pembayaran (28)"]) expect(t).toContain(x);
    expect(rows(out, "Penerimaan belum difakturkan")).toBe(25);
    expect(t).toContain("4 masih bisa memotong faktur, sisa Rp2.000"); // two of them stand on page 2
    for (const what of ["Lihat nota kredit", "Lihat pembayaran"]) expect(fold(out, what).open, what).toBe(false);
    for (const x of [`cabang=${B1.id}`, "hal=2", "terima=2"]) expect(hrefs(out, "terima")[0]).toContain(x);
    const two = await around({ cabang: B1.id, nota: "2" });
    expect(fold(two, "Lihat nota kredit").open).toBe(true);
    expect(fold(two, "Lihat pembayaran").open).toBe(false);
  });
});

describe("Komisi Saya", () => {
  it("25 of 60 bills; the sum is of all; page 2 keeps the month", async () => {
    io.mine = { role: "therapist", month: "2026-11", paid_with: [], debt: 0, lines: [], receivables: [], rows: of(60, (i) => ({ id: id(i), kind: "entitlement", at: "2026-11-05T02:00:00Z", type: "performer", amount: 10_000, item: "Facial", invoice: `INV-${i}`, branch: "Kemang" })) };
    io.done = { treatments: [], questions: [] };
    const out = await page(import("../../src/app/(app)/saya/komisi/page"), { bulan: "2026-11" });
    expect(text(out)).toContain("Rp600.000");
    expect(out.match(/Tagihan INV-/g)).toHaveLength(25);
    expect(text(out)).toContain("Tagihan 1 sampai 25 dari 60");
    expect(hrefs(out, "hal")[0]).toMatch(/bulan=2026-11&hal=2#rincian-komisi$/);
  });
});

describe("Pengguna & Akses", () => {
  const access = { kind: "ok", isOwner: true, selfId: id(0), branches: [], ownerGrants: [], duties: [], sessions: new Map(), ctx: { t: "t", r: "owner", b: "" },
    staff: of(40, (i) => ({ staffId: id(i), name: `Staf ${i}`, roles: [{ role: "nurse", branchIds: [] }], active: true, from: new Date(0), to: null })),
    log: of(60, (i) => ({ id: id(i), at: new Date("2026-12-05T02:00:00Z"), actor: "Olivia", action: "role_assign", subject: `Staf ${i}`, detail: null })) };
  it("staff and log come 25 to a page; page 2 of the log stays in its part", async () => {
    io.access = access;
    const mod = () => import("../../src/app/(app)/pengguna-akses/page");
    const out = await page(mod());
    expect(rows(out, "Staf dan sesi")).toBe(25);
    expect(text(out)).toContain("dari 40");
    const log = await page(mod(), { bagian: "riwayat" });
    expect(text(log)).toContain("Baris 1 sampai 25 dari 60");
    const next = hrefs(log, "hal")[0];
    expect(next).toContain("bagian=riwayat");
    expect(next).toContain("hal=2");
  });
});

describe("Rekap Harian", () => {
  const recap = (b: typeof B1) => ({ branch: b, day: "2026-12-25", today: false, as_of: "2026-12-26T00:00:00Z", timezone: "Asia/Jakarta", role: "owner", blind: false, money: [{ method: "cash", n: 2, amount: 90_000 }], refunds: 0, received: 90_000, top_ups: 0, deposits_in: 0,
    balance_used: 0, deposits_used: 0, sales: 80_000, delivered: 70_000, patients: { new: 1, returning: 2 }, no_show: 0, late_cancel: 0, treatments: [{ name: `Facial ${b.name}`, n: 3 }], treatments_done: 3, products: [], medicines_handed: 0, staff: [], open_bills: { n: 1, total: 5000 },
    visits_inside: 1, target: null, shifts: [] });
  const at = (...b: (typeof B1)[]) => { io.recap = { kind: "ok", ctx: { t: "t", r: "owner", b: "" }, branch: b.length === 1 ? b[0].id : null, branches: [B1, B2], recaps: b.map(recap) }; return page(import("../../src/app/(app)/kasir/rekap/page"), { hari: "2026-12-25" }); };
  it("of several branches the figures stand in view and the lines are closed, in the page all the same and marked for the paper", async () => {
    const out = await at(B1, B2);
    const shut = out.split('data-print-open=""').slice(1).map((x) => x.split("</details>")[0]);
    expect(shut).toHaveLength(2);
    shut.forEach((x, i) => { expect(x).toContain(`Facial ${[B1, B2][i].name}`); expect(x).not.toMatch(/<details[^>]*\sopen/); });
    const seen = text(out.replace(/<details[\s\S]*?<\/details>/g, ""));
    expect(seen.match(/Uang masuk Rp90\.000/g)).toHaveLength(2);
    expect(seen.match(/1 kunjungan belum selesai/g)).toHaveLength(2); // what is not finished is said without a press
  });
  it("a cashier who still counts reads no value of what was done; others read what it holds (A10-01)", async () => {
    const one = recap(B1);
    const draw = async (r: object) => { io.recap = { kind: "ok", ctx: { t: "t", r: "owner", b: "" }, branch: B1.id, branches: [B1, B2], recaps: [{ ...one, ...r }] }; return text(await page(import("../../src/app/(app)/kasir/rekap/page"), { hari: "2026-12-25" })); };
    const cashier = await draw({ role: "fo_cashier", blind: true, delivered: null });
    expect(cashier).toContain("Nilainya tampil setelah shift ditutup");
    expect(cashier).not.toMatch(/Rp70\.000|RpNaN|Rp0/);
    expect((await draw({})).match(/Tindakan, konsultasi, dan produk diserahkan senilai Rp70\.000/g)).toHaveLength(1);
  });
  it("one branch has nothing closed", async () => { expect(await at(B1)).not.toContain("<details"); });
});

const at = (hm: string) => new Date(`2026-12-24T${hm}:00+07:00`);
const ctx = { t: id(9), b: B1.id, r: "fo_cashier", s: "s" };
const steps = (v: string) => Object.fromEntries(STEP_COLUMNS.map((c) => [c, v]));
describe("Hari Ini on a busy day", () => {
  const visit = (i: number, over: object = {}) => ({ id: `v${i}`, kind: "booked", checkedInAt: at(`0${7 + Math.floor(i / 30)}:${String(10 + (i % 30)).padStart(2, "0")}`), appointmentId: null, startsAt: at("09:00"), patientId: `p${i}`, patientName: `Pasien Uji ${String(i).padStart(2, "0")}`, patientMrn: `RM-${i}`, blocker: null, closedAt: null, ...steps("not_started"), ...over });
  const wait = (waiting: boolean) => ({ what: waiting ? "menunggu dokter" : "sedang diperiksa", waiting, minutes: 5, since: at("09:00"), order: null });
  const day = async (n: number, served: number) => {
    const visits = of(n + served, (i) => visit(i, i < n ? {} : { intake: "done", doctor: "in_progress" }));
    io.board = { kind: "ok", ctx, branches: [B1], branch: B1, openPack: true, facts: { visits: {}, missing: {}, complaints: {} }, same: { joinable: [], joined: [] }, links: {}, down: [], late: {}, sales: {}, undone: [], choosing: [],
      waits: Object.fromEntries(visits.map((v, i) => [v.id, wait(i < n)])), numbers: Object.fromEntries(visits.map((v, i) => [v.id, { number: `A${i}`, list: i < n ? "menunggu" : "dilayani" }])),
      board: { now: at("10:00"), timezone: "Asia/Jakarta", today: "2026-12-24", visits, arrivals: [] } };
    return page(import("../../src/app/(app)/hari-ini/page"));
  };
  it("the first twelve who wait stand in view; the others and who is served are in the page under their number, and the heading counts everybody", async () => {
    const out = await day(20, 6);
    expect(text(out)).toContain("Sedang berjalan (26)");
    for (const i of of(26, (x) => x)) expect(out, String(i)).toContain(`Pasien Uji ${String(i).padStart(2, "0")}`);
    const more = fold(out, "Tampilkan 8 pasien lain yang menunggu atau perlu ditangani"), served = fold(out, "Sedang ditangani petugas");
    expect([more.open, served.open]).toEqual([false, false]);
    expect(text(served.body.split("</summary>")[0])).toMatch(/6/);
    const seen = out.replace(/<details[\s\S]*?<\/details>/g, "");
    expect(new Set(seen.match(/Pasien Uji \d\d/g))).toEqual(new Set(of(12, (i) => `Pasien Uji ${String(i).padStart(2, "0")}`)));
  });
  it("nobody waits: who is served is open", async () => { expect(fold(await day(0, 3), "Sedang ditangani petugas").open).toBe(true); });
});

describe("Antrean: one badge beside the name", () => {
  const queue = async (facts: object, waits: object = {}) => {
    io.queue = { kind: "ok", ctx, role: "manager", branches: [B1], branch: B1, facts: { visits: { v1: { patientId: "p1", purpose: null, service: null, servedAt: null, package: null } }, missing: {}, complaints: {}, ...facts }, waits, pickBranch: false, openPack: true,
      board: { now: at("10:00"), timezone: "Asia/Jakarta", today: "2026-12-24", branchId: B1.id, rooms: [], displays: [], tickets: [{ id: "t1", number: "A001", seq: 1, state: "waiting", calledAt: null, roomId: null, roomName: null, visitId: "v1", kind: "booked", patientId: "p1", patientName: "Sari Sintetis", patientMrn: "RM-1" }] } };
    const out = await page(import("../../src/app/(app)/antrean/page"));
    const row = out.split("<li").find((x) => x.includes("Sari Sintetis"))!.split("</li>")[0];
    return { badges: [...row.matchAll(/data-tone="[^"]*"[^>]*>([\s\S]*?)<\/span>/g)].map((m) => text(m[1])), said: text(`<x ${row}`) };
  };
  const pack = { v1: { patientId: "p1", purpose: null, service: null, servedAt: null, package: "active" } }, missing = { p1: ["telepon"] }, complaints = { p1: null };
  const waits = { v1: { what: "menunggu dokter", waiting: true, minutes: 40, since: at("09:20"), order: null } };
  it("complaint, then wait, then missing data, then package; the others are words of the line", async () => {
    const all = await queue({ visits: pack, missing, complaints }, waits);
    expect(all.badges).toHaveLength(1);
    expect(all.badges[0]).toMatch(/keluhan/i);
    for (const x of ["sudah menunggu", "data belum lengkap", "paket aktif"]) expect(all.said).toContain(x);
    const long = await queue({ visits: pack, missing }, waits);
    expect(long.badges).toHaveLength(1);
    expect(long.badges[0]).toMatch(/40 menit/);
    for (const x of ["data belum lengkap", "paket aktif"]) expect(long.said).toContain(x);
    expect((await queue({ visits: pack, missing })).badges).toEqual(["Data belum lengkap"]);
    expect((await queue({ visits: pack })).badges).toEqual(["Paket aktif"]);
    expect((await queue({})).badges).toEqual([]);
  });
});
