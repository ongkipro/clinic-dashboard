// HYG-AUDIT-39 W7 (HYG-AUDIT-2 review MINOR-4): a money form keeps its idempotency key after an unknown outcome and gets a fresh one after a
// known answer. The form remounts (and so draws a new key) only when n changes; an error that is not a domain refusal may have committed, so
// n must stay and a retry replays. The action helpers in ACTIONS follow kasir/retry.ts. HYG-AUDIT-95: a refusal returned before the
// database call keeps n as well (the key is unused, or the one to keep after an unknown outcome); only a malformed key rotates.
// HYG-AUDIT-96: the same rule in komisi, pembelian, stok (with Gudang & Depot and Impor Stok Awal), apotek and BC Pendamping. Not yet
// covered: keyed actions that keep their own check and rotate on every answer (system review BTN-06), among them Pendampingan Mulai,
// Simpan Draf / Kirim ke Dokter and Konfirmasi & Kirim ke Kasir (pendampingan/actions.ts inContext).
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = { throwing: new Error("socket hang up") as unknown, blocked: false, stale: false };
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({
  CONTEXT_COOKIE: "clinic_context",
  // purchasing: a stock depot writer and stock importer (stok/depot DEPOT_WRITERS, stok/impor IMPORTERS); the others leave roles to the database
  requestContext: async () => (io.blocked ? { kind: "blocked" } : { kind: "ok", active: { context: { actingRole: "purchasing" } } }),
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
const komisi = await import("../../src/app/(app)/komisi/actions");
const pembelian = await import("../../src/app/(app)/pembelian/actions");
const stok = await import("../../src/app/(app)/stok/actions");
const depot = await import("../../src/app/(app)/stok/depot/actions");
const imporStok = await import("../../src/app/(app)/stok/impor/actions");
const apotek = await import("../../src/app/(app)/apotek/actions");
const pendampingan = await import("../../src/app/(app)/pendampingan/actions");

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
  // HYG-AUDIT-96
  ["komisi Buka Batch", komisi.openBatchAction as Act, { period: "2026-01" }, { period: "x" }],
  ["komisi Ajukan Persetujuan", komisi.submitBatchAction as Act, { batch: U(20) }, { batch: "x" }],
  ["komisi Tandai Dibayar", komisi.markPaidAction as Act, { batch: U(20), method: "transfer" }, { method: "cek" }],
  ["komisi Putuskan Piutang Staf", komisi.decideReceivableAction as Act, { receivable: U(21), state: "settled", reason: "Dipotong gaji" }, { reason: "x" }],
  ["komisi Siapkan Aturan", komisi.createRuleAction as Act, { contribution_type: "closing_bc", name: "Aturan uji", kind: "percent", percent: "7,5" }, { percent: "0,001" }],
  ["komisi Versi Baru", komisi.newVersionAction as Act, { rule: U(22), kind: "fixed", amount: "50.000" }, { amount: "0" }],
  ["komisi Berlakukan Draf", komisi.decideVersionAction as Act, { version: U(23), action: "activate" }, { action: "maybe" }],
  ["pembelian Pemasok", pembelian.supplierAction as Act, { name: "PT Pemasok Uji" }, { name: "x" }],
  ["pembelian Simpan PO", pembelian.poSaveAction as Act, { supplier: U(30), "item:0": U(31), "qty:0": "2", "price:0": "10.000" }, { "qty:0": "0" }],
  ["pembelian Kirim PO", pembelian.poTransitionAction as Act, { po: U(32), action: "send" }, { action: "x" }],
  ["pembelian Terima Barang", pembelian.receiveAction as Act, {
    supplier: U(30), "item:0": U(31), "batch:0": "B-1", "expiry:0": "2031-01-31", "qty:0": "2", "cost:0": "10.000" }, { "expiry:0": "" }],
  ["pembelian Retur", pembelian.returnAction as Act, { supplier: U(30), batch: U(33), qty: "1", reason: "damaged", note: "Rusak saat diterima" }, { note: "x" }],
  ["pembelian Kirim Transfer", pembelian.transferSendAction as Act, { from: U(34), to: U(35), batch: U(33), qty: "1" }, { qty: "0" }],
  ["pembelian Terima Transfer", pembelian.transferActAction as Act, { transfer: U(36), action: "receive" }, { action: "x" }],
  ["pembelian Catat Faktur", pembelian.invoiceAction as Act, { supplier: U(30), number: "INV-1", date: "2026-01-05", receipt: U(37) }, { number: "" }],
  ["pembelian Bayar", pembelian.payAction as Act, { supplier: U(30), amount: "100.000", method: "bank_transfer", date: "2026-01-05" }, { amount: "0" }],
  ["pembelian Nota Kredit", pembelian.creditNoteAction as Act, { supplier: U(30), return: U(38), number: "NK-1", amount: "10.000", date: "2026-01-05" }, { amount: "0" }],
  ["pembelian Terapkan Nota Kredit", pembelian.applyCreditAction as Act, { credit: U(39), invoice: U(40) }, { invoice: "x" }],
  ["pembelian Batalkan Pembayaran", pembelian.reverseAction as Act, { kind: "payment", id: U(41), reason: "Salah catat" }, { reason: "x" }],
  ["pembelian Alokasikan", pembelian.allocateAction as Act, { payment: U(42), invoice: U(40) }, { invoice: "x" }],
  ["pembelian Hapus Harapan Kredit", pembelian.writeOffAction as Act, { return: U(38), reason: "Pemasok menolak" }, { reason: "x" }],
  ["stok Simpan Item", stok.saveItemAction as Act, { catalog_item: U(50), unit: "ml", storage: "ruang" }, { unit: "" }],
  // the supplier and unit-cost checks of Terima Stok run after the context checks, before the database (no longer thrown inside it)
  ["stok Terima Stok (penerimaan)", stok.receiveAction as Act, {
    item: U(51), batch_no: "B-1", expiry: "2031-01-31", quantity: "10", reason: "penerimaan", supplier: U(30), unit_cost: "12.500" }, { supplier: "" }],
  ["stok Terima Stok (stok awal)", stok.receiveAction as Act, {
    item: U(51), batch_no: "B-1", expiry: "2031-01-31", quantity: "10", reason: "stok_awal", unit_cost: "12.500" }, { unit_cost: "" }],
  ["stok Tahan Batch", stok.holdAction as Act, { batch: U(52), state: "quarantined", reason: "Suhu kulkas menyimpang" }, { reason: "x" }],
  ["stok Buka Vial", stok.openVialAction as Act, { batch: U(52), depot: U(53) }, { depot: "" }],
  ["stok Buang Sisa Vial", stok.disposeVialAction as Act, { vial: U(54), witness: U(55), reason: "Lewat batas pakai" }, { witness: "" }],
  ["stok Atur Min/Target", stok.levelAction as Act, { item: U(51), min: "2", target: "5" }, { target: "1" }],
  ["stok Mulai Hitung", stok.startCountAction as Act, { items: U(51) }, { depot: "x" }],
  ["stok Catat Hitungan", stok.recordCountAction as Act, { count: U(56), line: U(57), counted: "3" }, { counted: "x" }],
  ["stok Ajukan Hitungan", stok.submitCountAction as Act, { count: U(56), reason: "Hitung bulanan" }, { reason: "x" }],
  ["stok Batalkan Hitungan", stok.cancelCountAction as Act, { count: U(56) }, { count: "x" }],
  ["stok Kelas Bahan", stok.setClassAction as Act, { item: U(51), class: "precise" }, { class: "x" }],
  ["stok Catat Pemusnahan", stok.disposeAction as Act, { batch: U(52), quantity: "1", witness: U(55), reason: "Kedaluwarsa" }, { witness: "" }],
  ["stok Tandai Obat Khusus", stok.specialAction as Act, { catalog: U(58), reason: "Golongan psikotropika" }, { reason: "x" }],
  ["stok Cabut Tanda Khusus", stok.retireSpecialAction as Act, { catalog: U(58), reason: "Salah tandai" }, { reason: "x" }],
  // Gudang & Depot and Impor Stok Awal keep their own copy of the kasir rule (same outcomes); the role check also returns before the database
  ["depot Tambah Depot", depot.createDepotAction as Act, { name: "Depot Uji", kind: "ruang" }, { name: "x" }],
  ["depot Pindah Antar Depot", depot.moveAction as Act, { from: U(60), to: U(61), batch: U(62), quantity: "1" }, { quantity: "0" }],
  ["depot Ubah Depot", depot.updateDepotAction as Act, { depot: U(60), name: "Gudang Utama" }, { name: "x" }],
  ["impor Terima Stok Awal", imporStok.applyStockAction as Act, {
    branch: U(63), synthetic: "on", sheet: "kode_item,no_batch,kedaluwarsa,jumlah,harga_pokok_satuan\nITM-01,B-1,2031-01-31,10,1000",
    expect: JSON.stringify({ rows: 1, newItems: 0, valueIdr: "10000" }) }, { expect: "x" }],
  ["apotek Petakan", apotek.mapAction as Act, { version: U(70), row: "0", item: U(71), qty: "1" }, { qty: "0" }],
  ["apotek Siapkan Bahan", apotek.prepareMaterialsAction as Act, { item: U(72), from: U(73) }, { from: "" }],
  ["apotek Siapkan Produk", apotek.prepareAction as Act, { dispensing: U(74) }, { dispensing: "x" }],
  ["apotek Cetak Etiket", apotek.labelAction as Act, { dispensing: U(74) }, { dispensing: "x" }],
  ["apotek Serahkan", apotek.handOverAction as Act, { dispensing: U(74), note: "Etiket dicek ulang bersama pasien" }, { note: "" }],
  ["apotek Batalkan Penyerahan", apotek.cancelAction as Act, { dispensing: U(74), reason: "Salah resep" }, { reason: "x" }],
  ["apotek Keluarkan", apotek.issueRequestAction as Act, { request: U(75), from: U(73) }, { from: "" }],
  ["apotek Batalkan Permintaan Bahan", apotek.cancelRequestAction as Act, { request: U(75) }, { request: "x" }],
  ["pendampingan BC Pendamping", pendampingan.guidingAction as Act, { visit: U(80), plan: U(81) }, { plan: "x" }],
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
