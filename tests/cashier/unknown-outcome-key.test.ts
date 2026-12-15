// HYG-AUDIT-39 W7 (HYG-AUDIT-2 review MINOR-4): a money form keeps its idempotency key after an unknown outcome and gets a fresh one after a
// known answer. The form remounts (and so draws a new key) only when n changes; an error that is not a domain refusal may have committed, so
// n must stay and a retry replays. The action helpers in ACTIONS follow kasir/retry.ts. HYG-AUDIT-95: a refusal returned before the
// database call keeps n as well (the key is unused, or the one to keep after an unknown outcome); only a malformed key rotates. Not yet
// covered: keyed actions that keep their own check (system review BTN-06).
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = { throwing: new Error("socket hang up") as unknown, blocked: false, stale: false };
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({
  CONTEXT_COOKIE: "clinic_context",
  requestContext: async () => (io.blocked ? { kind: "blocked" } : { kind: "ok", active: { context: {} } }),
  appPool: async () => ({}),
}));
vi.mock("../../src/modules/org/context/context", async (orig) => ({ ...(await orig<object>()), staleContext: () => io.stale }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: async () => { throw io.throwing; } }));

const { CommandError } = await import("../../src/lib/command");
const { STALE_CONTEXT } = await import("../../src/modules/org/context/context");
const { GoLiveBlockedError } = await import("../../src/modules/vendor/profile/profile");
const { nAfter } = await import("../../src/app/(app)/kasir/retry");
const piutang = await import("../../src/app/(app)/piutang/actions");
const biaya = await import("../../src/app/(app)/keuangan/biaya/actions");
const bukuBesar = await import("../../src/app/(app)/keuangan/buku-besar/actions");
const kewajiban = await import("../../src/app/(app)/keuangan/kewajiban/actions");
const tutup = await import("../../src/app/(app)/kasir/tutup/actions");
const kasir = await import("../../src/app/(app)/kasir/actions");
const paketSaldo = await import("../../src/app/(app)/kasir/paket-saldo/actions");
const permintaan = await import("../../src/app/(app)/permintaan/actions");
const ruang = await import("../../src/app/(app)/ruang/actions");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ key: U(999), ...o })) f.set(k, v);
  return f;
};
type Act = (p: { n?: number }, f: FormData) => Promise<{ n?: number; error?: string }>;
// [name, action, fields that reach the database, an override that each action refuses before the database call (HYG-AUDIT-95)]
const ACTIONS: [string, Act, Record<string, string>, Record<string, string>][] = [
  ["piutang Terima Pembayaran", piutang.collectAction as Act, { receivable: U(1), method: "transfer", amount: "100.000" }, { amount: "0" }],
  ["piutang Hapus Buku (owner)", piutang.writeOffAction as Act, { receivable: U(1), reason: "Pasien pindah kota" }, { reason: "pendek" }],
  ["biaya Batalkan Biaya", biaya.reverseAction as Act, { expense: U(2), reason: "Salah catat" }, { reason: "x" }],
  ["buku-besar Kunci Periode", bukuBesar.lockAction as Act, { period: "2026-01" }, { period: "x" }],
  ["buku-besar Jurnal Manual", bukuBesar.manualAction as Act, {
    date: "2026-01-05", memo: "Koreksi uji jurnal manual", account0: "cash", debit0: "1000", account1: "bank", credit1: "1000" }, { date: "2026-02-30" }],
  ["kewajiban Catat PPN Masukan", kewajiban.inputCreditAction as Act, { period: "2026-01", amount: "1000", date: "2026-01-05", reference: "FP-1" }, { period: "x" }],
  ["tutup Tutup Kasir", tutup.countAction as Act, { shift: U(3), counted_cash: "100.000" }, { counted_cash: "abc" }],
  // HYG-AUDIT-89 (BTN-02): these kept their own copy of the check, which took an idempotency conflict as a known answer.
  // HYG-AUDIT-95: a cash Isi Saldo whose Uang diterima is re-typed too low is refused, and the corrected press must not post twice.
  ["paket-saldo Isi Saldo", paketSaldo.topUpAction as Act, { patient: U(4), method: "transfer", amount: "100.000" }, { method: "cash", tendered: "50.000" }],
  ["permintaan Setujui", permintaan.decideRequestAction as Act, { request: U(5), decision: "approve" }, { decision: "maybe" }],
  ["ruang Mulai Tindakan", ruang.startAction as Act, { visit: U(6), item: U(7), performer: U(8), identity: "on" }, { identity: "" }],
  ["kasir Terima Pembayaran", kasir.receiveAction as Act, { invoice: U(9), "m:0": "cash", "a:0": "100.000" }, { "t:0": "50.000" }],
];

describe("nAfter", () => {
  it("rotates after a domain refusal or the go-live gate, keeps n after anything else", () => {
    expect(nAfter({ n: 4 }, new CommandError("ERR_VERSION_CONFLICT"))).toBe(5);
    expect(nAfter({}, new GoLiveBlockedError())).toBe(1);
    expect(nAfter({ n: 4 }, new Error("connection terminated"))).toBe(4);
    expect(nAfter({}, "weird")).toBe(0);
    // REVIEW-W7 m1: the key was already used with another body (after an unknown outcome and an edit): keep it.
    expect(nAfter({ n: 4 }, new CommandError("ERR_IDEMPOTENCY_CONFLICT"))).toBe(4);
  });
});

describe.each(ACTIONS)("%s", (_name, act, fields, refusal) => {
  beforeEach(() => { io.throwing = new Error("connection terminated unexpectedly"); io.blocked = false; io.stale = false; });
  it("an unknown outcome keeps n (same key on retry) and says the result is uncertain", async () => {
    const r = await act({ n: 7 }, form(fields));
    expect(r.n).toBe(7);
    expect(r.error).toMatch(/belum pasti tersimpan/);
  });
  it("a known refusal rotates n (fresh key)", async () => {
    io.throwing = new CommandError("ERR_VERSION_CONFLICT");
    const r = await act({ n: 7 }, form(fields));
    expect(r.n).toBe(8);
    expect(r.error).not.toMatch(/belum pasti tersimpan/);
  });
  it("an idempotency conflict keeps n, so the next press cannot post under a fresh key", async () => {
    io.throwing = new CommandError("ERR_IDEMPOTENCY_CONFLICT");
    const r = await act({ n: 7 }, form(fields));
    expect(r.n).toBe(7);
    expect(r.error).toMatch(/Muat ulang halaman/); // the way out: a reload draws a fresh key and shows what committed
  });
  // HYG-AUDIT-95: the database answers with a known refusal here, so a press that reached it would rotate n: only the early return keeps 7.
  it("a refusal before the database call keeps n (after an unknown outcome the key is the one to keep)", async () => {
    io.throwing = new CommandError("ERR_VERSION_CONFLICT");
    const r = await act({ n: 7 }, form({ ...fields, ...refusal }));
    expect(r.n).toBe(7);
    expect(r.error).toBeTruthy();
    expect(r.error).not.toMatch(/belum pasti tersimpan/);
  });
  // HYG-AUDIT-95 (R3 review): the context checks return before the database too (a blocked role, a context switched in another tab).
  it("a blocked or stale context keeps n", async () => {
    io.throwing = new CommandError("ERR_VERSION_CONFLICT");
    io.blocked = true;
    const blocked = await act({ n: 7 }, form(fields));
    expect([blocked.n, blocked.error]).toEqual([7, expect.any(String)]);
    io.blocked = false;
    io.stale = true;
    const stale = await act({ n: 7 }, form(fields));
    expect([stale.n, stale.error]).toEqual([7, STALE_CONTEXT]);
  });
  // The database answers with an unknown outcome here (n would stay 7), so only the key check rotates n.
  it("a malformed key rotates n: it never reached the database, and only a remount draws a valid one", async () => {
    const r = await act({ n: 7 }, form({ ...fields, key: "bukan-uuid" }));
    expect(r.n).toBe(8);
    expect(r.error).not.toMatch(/belum pasti tersimpan/);
  });
});
