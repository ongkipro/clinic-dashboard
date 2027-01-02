// HYG-AUDIT-39 W7 (HYG-AUDIT-2 review MINOR-4): a money form keeps its idempotency key after an unknown outcome and gets a fresh one after a
// known answer. The form remounts (and so draws a new key) only when n changes; an error that is not a domain refusal may have committed, so
// n must stay and a retry replays. The action helpers in ACTIONS follow kasir/retry.ts. HYG-AUDIT-95: a refusal returned before the
// database call keeps n as well (the key is unused, or the one to keep after an unknown outcome); only a malformed key rotates.
// HYG-AUDIT-96: the same rule in komisi, pembelian, stok (with Gudang & Depot and Impor Stok Awal), apotek and BC Pembimbing; HYG-AUDIT-118: pesan; later templat (templates and letters), Pendampingan, Program
// Member and Voucher Platform.
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = { throwing: new Error("socket hang up") as unknown, result: undefined as unknown, blocked: false, stale: false, proof: true, port: true, run: false };
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({ stepUp: async () => (io.proof ? {} : null), freshStepUp: async () => (io.proof ? {} : null) }) })); // templat: signing and correcting a letter
vi.mock("../../src/modules/org/context/store", () => ({
  CONTEXT_COOKIE: "clinic_context",
  // purchasing: a stock depot writer and stock importer (stok/depot DEPOT_WRITERS, stok/impor IMPORTERS); the others leave roles to the database
  requestContext: async () => (io.blocked ? { kind: "blocked" } : { kind: "ok", active: { context: { actingRole: "purchasing" } } }),
  appPool: async () => ({}),
}));
vi.mock("../../src/modules/payments/worker-pool", () => ({ workerPool: async () => ({}) }));
vi.mock("../../src/modules/vendor/billing/server-port", () => ({ billingPort: () => (io.port ? {} : null) }));
vi.mock("../../src/modules/org/context/context", async (orig) => ({ ...(await orig<object>()), staleContext: () => io.stale }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => { if (io.run) return fn({}); if (io.result !== undefined) return io.result; throw io.throwing; } }));

const { CommandError } = await import("../../src/lib/command");
const { STALE_CONTEXT } = await import("../../src/modules/org/context/context");
const { UNSURE } = await import("../../src/lib/unsure");
const { GoLiveBlockedError } = await import("../../src/modules/vendor/profile/profile");
const { nAfter } = await import("../../src/app/(app)/kasir/retry");
const piutang = await import("../../src/app/(app)/piutang/actions");
const biaya = await import("../../src/app/(app)/keuangan/biaya/actions");
const rutin = await import("../../src/app/(app)/keuangan/biaya-rutin/actions");
const bukuBesar = await import("../../src/app/(app)/keuangan/buku-besar/actions");
const penyerahan = await import("../../src/app/(app)/keuangan/buku-besar/penyerahan/actions");
const mulai = await import("../../src/app/(app)/keuangan/buku-besar/mulai/actions");
const pajak = await import("../../src/app/(app)/keuangan/pajak/actions");
const mesin = await import("../../src/app/(app)/keuangan/mesin/actions");
const templatPaket = await import("../../src/app/(app)/layanan/paket/actions");
const kewajiban = await import("../../src/app/(app)/keuangan/kewajiban/actions");
const dp = await import("../../src/app/(app)/kasir/dp/actions");
const { DepositError } = await import("../../src/modules/cashier/deposits/deposits");
const tutup = await import("../../src/app/(app)/kasir/tutup/actions");
const kas = await import("../../src/app/(app)/keuangan/kas-kecil/actions");
const bank = await import("../../src/app/(app)/keuangan/rekon/bank/actions");
const kasir = await import("../../src/app/(app)/kasir/actions");
const hariIni = await import("../../src/app/(app)/hari-ini/actions");
const privasi = await import("../../src/app/(app)/privasi/actions");
const dsr = await import("../../src/app/(app)/privasi/permintaan/actions");
const tagihan = await import("../../src/app/(app)/saya/tagihan-server/actions");
const paketSaldo = await import("../../src/app/(app)/kasir/paket-saldo/actions");
const permintaan = await import("../../src/app/(app)/permintaan/actions");
const ruang = await import("../../src/app/(app)/ruang/actions");
const komisi = await import("../../src/app/(app)/komisi/actions");
const target = await import("../../src/app/(app)/staf/target/actions");
const pembelian = await import("../../src/app/(app)/pembelian/actions");
const stok = await import("../../src/app/(app)/stok/actions");
const depot = await import("../../src/app/(app)/stok/depot/actions");
const imporStok = await import("../../src/app/(app)/stok/impor/actions");
const apotek = await import("../../src/app/(app)/apotek/actions");
const pendampingan = await import("../../src/app/(app)/pendampingan/actions");
const member = await import("../../src/app/(app)/katalog/member/actions");
const platform = await import("../../src/app/(app)/katalog/voucher-platform/actions");
const choices = await import("../../src/app/(app)/pendampingan/choices-actions");
const pesan = await import("../../src/app/(app)/pesan/actions");
const templat = await import("../../src/app/(app)/templat/actions");
const kredensial = await import("../../src/app/(app)/staf/kredensial-actions");
const dokumen = await import("../../src/app/(app)/kepatuhan/dokumen/actions");
const logbook = await import("../../src/app/(app)/logbook/actions");
const insiden = await import("../../src/app/(app)/keluhan/insiden/actions");
const pelimpahan = await import("../../src/app/(app)/pelimpahan/actions");
const kompetensi = await import("../../src/app/(app)/staf/kompetensi/actions");
const alat = await import("../../src/app/(app)/ruang/device-actions");
const antrean = await import("../../src/app/(app)/antrean/actions");
const jadwal = await import("../../src/app/(app)/jadwal/actions");
const caller = await import("../../src/app/(app)/jadwal/baru/caller-actions");
const hold = await import("../../src/app/(app)/jadwal/hold-actions");
const lead = await import("../../src/app/(app)/lead/actions");
const voucher = await import("../../src/app/(app)/pasien/[id]/voucher-actions");
const profil = await import("../../src/app/(app)/pasien/[id]/actions");
const gabung = await import("../../src/app/(app)/pasien/gabung/actions");
const batal = await import("../../src/app/(app)/pasien/gabung/batal/[id]/actions");
const segmen = await import("../../src/app/(app)/pasien/_components/actions");
const kampanye = await import("../../src/app/(app)/kampanye/actions");
const foto = await import("../../src/app/(app)/pemeriksaan/_media/actions");
const harga = await import("../../src/app/(app)/katalog/harga-cabang/actions");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ key: U(999), ...o })) f.set(k, v);
  return f;
};
const PDF = new File(["%PDF-1.4"], "uji.pdf", { type: "application/pdf" }) as unknown as string; // form() sets it as it is
type Act = (p: { n?: number }, f: FormData) => Promise<{ n?: number; error?: string }>;
// [name, action, fields that reach the database, an override that each action refuses before the database call (HYG-AUDIT-95)]
const ACTIONS: [string, Act, Record<string, string>, Record<string, string>][] = [
  ["piutang Terima Pembayaran", piutang.collectAction as Act, { receivable: U(1), method: "transfer", amount: "100.000" }, { amount: "0" }],
  ["piutang Hapus Buku (owner)", piutang.writeOffAction as Act, { receivable: U(1), reason: "Pasien pindah kota" }, { reason: "pendek" }],
  ["shift Bagi Uang", tutup.handOverAction as Act, { shift: U(2), to_bank: "0", to_petty: "0" }, { to_bank: "x" }],
  ["kas kecil Isi", kas.moveAction as Act, { branch: U(2), kind: "fill", amount: "1000", date: "2026-12-24" }, { amount: "x" }],
  ["kas kecil Hitung", kas.countAction as Act, { branch: U(2), counted: "1000" }, { counted: "x" }],
  ["kas kecil Batalkan", kas.reverseAction as Act, { move: U(2), note: "Salah catat" }, { note: "x" }],
  ["saldo bank Isi", bank.balanceAction as Act, { account: U(2), month: "2026-11", balance: "1000" }, { balance: "x" }],
  ["saldo bank Tambah Rekening", bank.accountAction as Act, { name: "BCA Uji", last4: "1234" }, { last4: "x" }],
  ["biaya Batalkan Biaya", biaya.reverseAction as Act, { expense: U(2), reason: "Salah catat" }, { reason: "x" }],
  ["buku-besar Kunci Periode", bukuBesar.lockAction as Act, { period: "2026-01" }, { period: "x" }],
  ["buku-besar Jurnal Manual", bukuBesar.manualAction as Act, {
    date: "2026-01-05", memo: "Koreksi uji jurnal manual", account0: "cash", debit0: "1000", account1: "bank", credit1: "1000" }, { date: "2026-02-30" }],
  ["buku-besar Balik Jurnal", bukuBesar.reverseAction as Act, { entry: U(44), date: "2026-01-05", memo: "Salah pilih akun" }, { memo: "x" }],
  ["buku-besar Produk Belum Ditagih", penyerahan.settleAction as Act, { dispensing: U(41), cause: "never_billed", note: "Pasien pulang tanpa tagihan" }, { cause: "x" }],
  ["mulai buku Simpan Saldo Awal", mulai.openingAction as Act, { starts_on: "2026-01-01", credit: "", source: "Rekening koran akhir bulan", "saldo:bank:-": "1000" }, { source: "x" }],
  ["mulai buku Mulai Buku Resmi", mulai.activateAction as Act, { draft: U(42) }, { draft: "x" }],
  ["mulai buku Koreksi", mulai.correctAction as Act, { starts_on: "2026-01-01", target: "bank:-", direction: "more", amount: "1000", memo: "Salah baca rekening" }, { amount: "0" }],
  ["pajak Catat Faktur", pajak.markAction as Act, { invoice: "INV-1", number: "0400250000000001", issued_on: "2026-01-05" }, { issued_on: "x" }],
  ["pajak Batalkan Catatan", pajak.unmarkAction as Act, { id: U(43), reason: "Faktur dibatalkan akuntan" }, { reason: "x" }],
  ["pajak Omzet Sebelum Aplikasi", pajak.turnoverAction as Act, { amount: "1000", source: "Laporan sistem lama" }, { amount: "" }],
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
  ["komisi Ajukan Persetujuan", komisi.submitBatchAction as Act, { batch: U(20), seen: "abc", pay_on: "2026-12-28" }, { batch: "x" }],
  ["komisi Tandai Dibayar", komisi.markPaidAction as Act, { batch: U(20), method: "transfer" }, { method: "cek" }],
  ["komisi Putuskan Piutang Staf", komisi.decideDebtAction as Act, { receivable: U(21), waived: "1.000", reason: "Kesepakatan" }, { reason: "x" }],
  ["komisi Siapkan Aturan", komisi.createRuleAction as Act, { contribution_type: "closing_bc", name: "Aturan uji", kind: "percent", percent: "7,5" }, { percent: "0,001" }],
  ["komisi Versi Baru", komisi.newVersionAction as Act, { rule: U(22), kind: "fixed", amount: "50.000" }, { amount: "0" }],
  ["komisi Berlakukan Draf", komisi.decideVersionAction as Act, { version: U(23), action: "activate" }, { action: "maybe" }],
  ["staf Tetapkan Target", target.setTargetAction as Act, { staff: U(24), period: "2026-11", closing: "25000000" }, { plans: "99999" }],
  ["pembelian Pemasok", pembelian.supplierAction as Act, { name: "PT Pemasok Uji" }, { name: "x" }],
  ["pembelian Simpan PO", pembelian.poSaveAction as Act, { supplier: U(30), "item:0": U(31), "qty:0": "2", "price:0": "10.000" }, { "qty:0": "0" }],
  ["pembelian Kirim PO", pembelian.poTransitionAction as Act, { po: U(32), action: "send" }, { action: "x" }],
  ["pembelian Terima Barang", pembelian.receiveAction as Act, {
    supplier: U(30), "item:0": U(31), "batch:0": "B-1", "expiry:0": "2031-01-31", "qty:0": "2", "cost:0": "10.000" }, { "expiry:0": "" }],
  ["pembelian Retur", pembelian.returnAction as Act, { supplier: U(30), batch: U(33), qty: "1", reason: "damaged", note: "Rusak saat diterima" }, { note: "x" }],
  ["pembelian Kirim Transfer", pembelian.transferSendAction as Act, { from: U(34), to: U(35), batch: U(33), qty: "1" }, { qty: "0" }],
  ["pembelian Terima Transfer", pembelian.transferReceiveAction as Act, { transfer: U(36), "line:0": U(37), "good:0": "1", checked: "on" }, { "good:0": "x" }],
  ["pembelian Catat Faktur", pembelian.invoiceAction as Act, { supplier: U(30), number: "INV-1", date: "2026-01-05", receipt: U(37) }, { number: "" }],
  ["pembelian Bayar", pembelian.payAction as Act, { supplier: U(30), amount: "100.000", method: "bank_transfer", date: "2026-01-05" }, { amount: "0" }],
  ["pembelian Nota Kredit", pembelian.creditNoteAction as Act, { supplier: U(30), return: U(38), number: "NK-1", amount: "10.000", date: "2026-01-05" }, { amount: "0" }],
  ["pembelian Terapkan Nota Kredit", pembelian.applyCreditAction as Act, { credit: U(39), invoice: U(40) }, { invoice: "x" }],
  ["pembelian Batalkan Pembayaran", pembelian.reverseAction as Act, { kind: "payment", id: U(41), reason: "Salah catat" }, { reason: "x" }],
  ["pembelian Alokasikan", pembelian.allocateAction as Act, { payment: U(42), invoice: U(40) }, { invoice: "x" }],
  ["pembelian Hapus Tagihan ke Pemasok", pembelian.writeOffAction as Act, { return: U(38), reason: "Pemasok menolak" }, { reason: "x" }],
  ["pembelian Uang Kembali", pembelian.creditRefundAction as Act, { credit: U(39), amount: "10.000", date: "2026-01-05", reference: "TRF-1" }, { reference: "" }],
  ["pembelian Kreditkan PPN", pembelian.vatCreditAction as Act, { invoice: U(40), amount: "11000", date: "2026-01-05", number: "0100012600000001" }, { date: "" }],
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
  ["stok Simpan Hitungan", stok.submitCountAction as Act, { count: U(56), do: "save", [`c:${U(57)}`]: "3" }, { [`c:${U(57)}`]: "x" }],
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
  ["pendampingan Pilih Paket", choices.packageAction as Act, { visit: U(80), item: U(81), choose: "1" }, { item: "x" }],
  ["pendampingan Batalkan Paket", choices.packageAction as Act, { visit: U(80), item: U(81), choose: "0" }, { item: "x" }],
  ["pendampingan Pasien Tidak Membeli", choices.noPurchaseAction as Act, { visit: U(80), reason: "price" }, { reason: "" }],
  ["pendampingan Pasien Jadi Membeli", choices.withdrawNoPurchaseAction as Act, { visit: U(80) }, { visit: "x" }],
  ["pendampingan Mulai", pendampingan.openAction as Act, { visit: U(80) }, { visit: "x" }],
  ["pendampingan Simpan Draf", pendampingan.saveAction as Act, { intake: U(82), visit: U(80), complaint: "Kulit kusam" }, { intake: "x" }],
  ["pendampingan Kirim ke Kasir", pendampingan.confirmAction as Act, { visit: U(80), item: U(81), [`qty_${U(81)}`]: "1" }, { [`qty_${U(81)}`]: "x" }],
  ["pendampingan Kirim ke Kasir, nothing ticked", pendampingan.confirmAction as Act, { visit: U(80), item: U(81) }, { item: "x" }],
  ["member Buat Level", member.createLevelAction as Act, { name: "Emas", deposit: "5.000.000", percent: "10", days: "365" }, { percent: "0" }],
  ["voucher platform Tambah Platform", platform.addPlatformAction as Act, { name: "Platform Uji" }, { name: "x" }],
  ["voucher platform Tambah Penawaran", platform.createOfferAction as Act, { platform: U(83), name: "Facial Uji", item: U(84), price: "100.000" }, { price: "0" }],
  ["pendampingan BC Pembimbing", pendampingan.guidingAction as Act, { visit: U(80), plan: U(81) }, { plan: "x" }],
  // HYG-AUDIT-118: a WhatsApp message sent twice after a lost answer
  ["pesan Balas", pesan.replyAction as Act, { conversation: U(90), body: "Halo, ada yang bisa kami bantu?" }, { body: "" }],
  ["pesan Templat", pesan.templateSendAction as Act, { conversation: U(90), template: U(91), param: "Kemang" }, { param: "" }],
  ["pesan Simpan Draf Templat", pesan.saveTemplateAction as Act, {
    name: "pengingat_uji", category: "utility", body: "Halo {{1}}, kami menunggu Anda." }, { name: "X" }],
  // a second template or letter after a lost answer
  ["templat Simpan Templat", templat.saveTemplateAction as Act, { kind: "receipt", name: "Struk Uji", body: "Isi templat uji", paper: "80mm" }, { name: "x" }],
  ["templat Simpan Versi", templat.saveTemplateAction as Act, { template: U(100), kind: "receipt", body: "Isi templat uji", paper: "80mm" }, { body: "x" }],
  ["templat Pensiunkan", templat.retireTemplateAction as Act, { template: U(100) }, { template: "x" }],
  ["templat Buat Surat", templat.createLetterAction as Act, { visit: U(101), template_version: U(102) }, { template_version: "" }],
  ["templat Simpan Draf", templat.saveLetterAction as Act, { letter: U(103), body: "Isi surat uji" }, { body: "x" }],
  ["templat Simpan Koreksi", templat.correctLetterAction as Act, { letter: U(103), body: "Isi surat uji", reason: "Salah tanggal" }, { totp_code: "12" }],
  ["templat Tanda Tangani", templat.signLetterAction as Act, { letter: U(103), shown: "2026-01-05T03:00:00.123456+00:00" }, { shown: "x" }],
  // N07: permits and branch papers; a second paper after a lost answer would count as the newer one
  ["staf Simpan Kredensial", kredensial.recordCredentialAction as Act, {
    staff_id: U(110), kind: "sip", profession: "dokter", branch_id: U(111), number: "SIP-1", issuer: "Dinas Kesehatan", valid_from: "2026-01-05", expires_on: "2027-01-05" }, { expires_on: "2025-01-05" }],
  ["staf Verifikasi Kredensial", kredensial.decideCredentialAction as Act, { id: U(112), staff_id: U(110), verdict: "verified" }, { verdict: "x" }],
  ["staf Cabut Kredensial", kredensial.endCredentialAction as Act, { id: U(112), staff_id: U(110), state: "revoked", reason: "Salah nomor" }, { reason: "x" }],
  ["staf Periksa Sendiri", kredensial.verifyAloneAction as Act, { id: U(112), staff_id: U(110), note: "Dicocokkan dengan kartu asli", agree: "ya", file: PDF }, { agree: "" }],
  ["kepatuhan Simpan Dokumen Cabang", dokumen.recordPaperAction as Act, {
    branch: U(111), kind: "akreditasi", issuer: "Lembaga Uji", document_date: "2026-01-05", valid_until: "2031-01-05", file: PDF }, { valid_until: "" }],
  // N15, P22 (0227, 0231): registers are insert-only, so a second row after a lost answer would stay
  ["logbook Catat Limbah Disimpan", logbook.entryAction as Act, {
    branch: U(120), kind: "waste_stored", performed_on: "2026-01-05", waste_category: "infectious", storage: "normal", quantity_grams: "800" }, { quantity_grams: "0" }],
  ["logbook Periksa Kit", logbook.entryAction as Act, {
    branch: U(120), kind: "emergency_kit", event: "check", performed_on: "2026-01-05", complete: "yes", sealed: "yes" }, { sealed: "" }],
  ["logbook Catat Suhu", logbook.entryAction as Act, {
    branch: U(120), kind: "temperature", performed_on: "2026-01-05", place: U(121), slot: "morning", low: "3", high: "7,5", now: "5" }, { now: "9" }],
  ["logbook Daftar Isi Kit", logbook.kitListAction as Act, { branch: U(120), place: "Ruang 1", contents: "Adrenalin 2 ampul" }, { contents: "" }],
  ["logbook Tambah Tempat", logbook.placeAction as Act, { branch: U(120), name: "Kulkas obat", place_kind: "fridge", low: "2", high: "8" }, { low: "9" }],
  ["insiden Tambah Laporan ke Luar", insiden.lineAction as Act, { incident: U(122), step: "add", channel: "bpom_obat", recipient: "BPOM" }, { recipient: "" }],
  ["insiden Catat Pengiriman", insiden.lineAction as Act, { incident: U(122), line: U(123), step: "send", sent_on: "2026-01-05" }, { sent_on: "" }],
  ["insiden Bukan Insiden", insiden.declineAction as Act, { task: U(124), reason: "Keluhan rasa tidak nyaman biasa" }, { reason: "" }],
  ["pelimpahan Catat Pelimpahan", pelimpahan.delegationAction as Act, {
    staff: U(125), category: "peeling_chemical", valid_from: "2026-01-05", valid_until: "2026-12-05", paper_ref: "Map 3" }, { paper_ref: "" }],
  ["pelimpahan Cabut", pelimpahan.revokeAction as Act, { delegation: U(126), reason: "Pindah cabang" }, { reason: "" }],
  ["pelimpahan Ubah Aturan", pelimpahan.holdAction as Act, { mode: "hold", from: "2027-01-01", reason: "Surat sudah lengkap" }, { from: "" }],
  ["pelimpahan Konfirmasi", pelimpahan.confirmAction as Act, { execution: U(127) }, { note: "x" }],
  ["staf Catat Surat Kompetensi", kompetensi.letterAction as Act, { staff: U(125), number: "SK-1", issuer: "Kolegium", expires_on: "2027-01-05" }, { expires_on: "" }],
  ["staf Tempat Praktik", kompetensi.placesAction as Act, { staff: U(125), outside: "2" }, { outside: "x" }],
  // the front desk, leads and patients (outside review ts-schedule-01 to 03)
  ["antrean Daftarkan Kunjungan", antrean.walkInAction as Act, { patient: U(130), separate: "1" }, { purpose: "x" }],
  ["antrean Panggil", antrean.callAction as Act, { ticket: U(131), room: U(132) }, { room: "x" }],
  ["antrean Pasangkan Layar TV", antrean.pairAction as Act, { label: "TV Lobi" }, { label: "x" }],
  ["jadwal Buat Janji", jadwal.createAction as Act, { branch: U(133), patient: U(130), version: U(134), start: "2027-01-05T03:00:00Z", channel: "phone" }, { start: "" }],
  ["jadwal Ubah Jadwal", jadwal.rescheduleAction as Act, { id: U(135), start: "2027-01-05T03:00:00Z", shown: "none" }, { shown: "x" }],
  ["jadwal Batalkan", jadwal.cancelAction as Act, { id: U(135), cause: "pasien", reason: "Pasien berhalangan", shown: "none" }, { reason: "x" }],
  ["jadwal Daftar Tunggu", jadwal.waitlistAddAction as Act, { branch: U(133), patient: U(130), item: U(136) }, { item: "x" }],
  ["jadwal Pasien Baru", caller.callerAction as Act, { full_name: "Sari Sintetis", birth_date: "1990-01-05", sex: "female", phone: "081290010077", branch: U(133) }, { full_name: "" }],
  ["lead Tambah Lead", lead.createLeadAction as Act, { source: "phone", contact_name: "Sari Sintetis" }, { contact_name: "x" }],
  ["lead Diajak Oleh", lead.leadReferralAction as Act, { lead: U(137), inviter: U(130) }, { inviter: "x" }],
  ["lead Catat Kontak", lead.leadContactAction as Act, { lead: U(137), result: "tidak_merespons" }, { result: "x" }],
  ["voucher Beri", voucher.giveVoucherAction as Act, { patient: U(130), amount: "50.000", reason: "maaf", valid_to: "2027-01-05" }, { amount: "" }],
  ["voucher Tarik", voucher.withdrawVoucherAction as Act, { patient: U(130), voucher: U(138) }, { voucher: "x" }],
  ["voucher Diajak Oleh", voucher.patientReferralAction as Act, { patient: U(130), inviter: U(139) }, { inviter: "x" }],
  ["pasien Gabungkan", gabung.mergeAction as Act, { pair_a: U(140), pair_b: U(141), survivor: U(140), reason: "Data ganda pendaftaran" }, { reason: "x" }],
  ["pasien Batalkan Penggabungan", batal.undoAction as Act, { merge: U(142), reason: "Ternyata pasien berbeda", do: "batal", seen: "" }, { reason: "x" }],
  ["kampanye Simpan Segmen", kampanye.saveSegmentAction as Act, { name: "Segmen uji", sex: "female" }, { name: "x" }],
  ["foto Simpan Foto", foto.uploadAction as Act, { path: `/pemeriksaan/${U(140)}`, visit: U(140), patient: U(141), angle: "depan", area: "face", full: new Blob(["foto"]) as never }, { area: "" }],
  ["foto Hapus Foto", foto.removeAction as Act, { path: `/pemeriksaan/${U(140)}`, media: U(142), reason: "Foto buram" }, { reason: "x" }],
  ["pasien Simpan Segmen", segmen.saveSegmentAction as Act, { name: "Segmen uji", visiting_now: "on" }, { name: "x" }],
  ["ruang Catat Alat dan Setelan", alat.deviceLineAction as Act, { execution: U(127), device: U(128), type: "", areas: JSON.stringify([{ area: "Pipi", other: "12 J/cm2" }]) }, { areas: JSON.stringify([{ area: "", other: "12 J/cm2" }]) }],
  ["ruang Isi Tembakan", alat.deviceCountsAction as Act, { execution: U(127), [`count:${U(129)}`]: "1200" }, { [`count:${U(129)}`]: "0" }],
  // review A1: a refusal before the database after a lost answer. Second rows in the real database: privacy/second-record.test.ts
  ["hari ini Pasien Datang", hariIni.checkInAction as Act, { id: U(150) }, { id: "x" }],
  ["hari ini Tutup Kunjungan", hariIni.closeVisitAction as Act, { id: U(151) }, { id: "x" }],
  ["hari ini Gabungkan", hariIni.joinVisitAction as Act, { id: U(150), visit: U(151) }, { visit: "x" }],
  ["pasien Catat Persetujuan", profil.grantAction as Act, { patient: U(130), purpose: "clinical_photo", channel: "paper", text: U(152) }, { text: "" }],
  ["pasien Tarik Persetujuan", profil.withdrawAction as Act, { patient: U(130), consent: U(153), channel: "paper", reason: "Permintaan pasien" }, { reason: "x" }],
  ["privasi Terbitkan Versi Baru", privasi.publishTextAction as Act, { purpose: "marketing_wa", body: "Saya setuju menerima pesan promosi." }, { body: "x" }],
  ["privasi Tambah Pemroses", privasi.processorAction as Act, { name: "PT Uji", role: "processor" }, { role: "x" }],
  ["privasi Catat Kebocoran", privasi.recordBreachAction as Act, { aware_at: "2026-01-05T10:00", affected_count: "5" }, { affected_count: "-1" }],
  ["privasi Tidak Wajib Diberitahukan", privasi.concludeAction as Act, { id: U(154), notifiable: "no", reason: "Data tidak terbaca" }, { notifiable: "x" }],
  ["privasi Tambah Pemberitahuan", privasi.noticeAction as Act, { id: U(154), recipient_kind: "authority", sent_at: "2026-01-05T10:00", file: PDF }, { file: "" }],
  ["permintaan data Catat", dsr.logDsrAction as Act, {
    requester_kind: "patient", right: "access", channel: "in_person", received_at: "2026-01-05T10:00", confirm_received_at: "on" }, { received_at: "" }],
  ["permintaan data Salinan siap tanggal", dsr.copyReadyAction as Act, { id: U(155), branch: U(133), ready_on: "2026-01-05" }, { ready_on: "" }],
  ["permintaan data Teruskan ke Cabang", dsr.sendCopyTaskAction as Act, { id: U(155), branch: U(133) }, { branch: "" }],
  ["permintaan data Pindahkan", dsr.moveCopyTaskAction as Act, { id: U(155), branch: U(133) }, { branch: "" }],
  ["mesin Tambah", mesin.addMachineAction as Act, { kind: "edc", branch: U(2), name: "EDC depan" }, { name: "x" }],
  ["templat paket Berbagi Keluarga", templatPaket.sharingAction as Act, { item: U(9), enabled: "1", reason: "Permintaan pasien" }, { reason: "x" }],
  ["tagihan server Bayar", tagihan.bayarAction as Act, { invoice: U(156), channel: "QRIS" }, { channel: "" }],
  ["tagihan server Kami Potong", tagihan.potongAction as Act, { invoice: U(156) }, { invoice: "x" }],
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
    expect(r.error).toMatch(/belum pasti (tersimpan|dibuat)/i);
  });
  it("a known refusal rotates n (fresh key)", async () => {
    io.throwing = new CommandError("ERR_VERSION_CONFLICT");
    const r = await act({ n: 7 }, form(fields));
    expect(r.n).toBe(8);
    expect(r.error).not.toMatch(/belum pasti/i);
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
    expect(r.error).not.toMatch(/belum pasti/i);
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
    expect(r.error).not.toMatch(/belum pasti/i);
  });
});

describe("the front desk (outside review ts-schedule-01, 02)", () => {
  beforeEach(() => { io.throwing = new Error("connection terminated unexpectedly"); io.result = undefined; io.blocked = io.stale = false; });
  it("Pasien Baru: a lost answer keeps the question about a similar patient, so the same button repeats the same request", async () => {
    const typed = { full_name: "Sari Sintetis", birth_date: "1990-01-05", sex: "female", phone: "081290010077", branch: U(133), decision: "new" };
    const matches = [{ id: U(130), mrn: "RM-1", fullName: "Sari Sintetis", birthYear: 1990, maskedPhone: null }];
    const lost = await caller.callerAction({ n: 3, matches }, form(typed));
    expect(lost).toMatchObject({ n: 3, matches, error: expect.stringContaining("Tekan Orang lain, simpan pasien baru sekali lagi") });
    io.stale = true;
    expect(await caller.callerAction(lost, form(typed))).toMatchObject({ n: 3, matches });
  });
  it("Hitung of an undone merge never moves the key of the undo", async () => {
    const f = { merge: U(142), reason: "Ternyata pasien berbeda", do: "hitung" };
    io.throwing = new CommandError("ERR_NOT_FOUND");
    expect((await batal.undoAction({ n: 7 }, form(f))).n).toBe(7);
    io.result = { outcome: { stamp: "s", moved: 0, left: 0, short: 0 }, rows: [], survivor: { name: "A" }, merged: { name: "B" } };
    try { expect(await batal.undoAction({ n: 7 }, form(f))).toMatchObject({ n: 7, ok: expect.stringContaining("sudah dihitung") }); } finally { io.result = undefined; }
  });
  it("the patient's profile keeps its key when nothing was sent", async () => {
    const before = JSON.stringify({ full_name: "S", birth_date: "1990-01-05", sex: "female", religion: "not_filled", occupation: "", education: "not_filled", marital_status: "not_filled", address: null, phone: "+62" });
    const post = (o: Record<string, string>) => profil.completeAction({ n: 7 }, form({ key_nik: U(998), patient: U(130), before, nik: "3171012345670001", ...o }));
    expect(await post({})).toMatchObject({ keep: true });
    for (const bad of [{ nik: "" }, { nik: "12" }]) expect(await post(bad), JSON.stringify(bad)).toMatchObject({ keep: true, error: expect.any(String) });
    io.stale = true;
    expect(await post({})).toMatchObject({ keep: true, error: STALE_CONTEXT });
    io.stale = false;
    io.throwing = new CommandError("ERR_VERSION_CONFLICT");
    expect((await post({})).keep).toBeFalsy();
  });
  it("a voucher and late money: decimals, a minus and words are refused, never read as another amount; a day that does not exist is refused", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const asked = (r: { error?: string }) => /belum pasti/.test(r.error ?? "");
    const give = async (o: Record<string, string>) => asked(await voucher.giveVoucherAction({}, form({ patient: U(130), reason: "maaf", valid_to: "2027-01-05", amount: "50.000", ...o })));
    const late = async (o: Record<string, string>) => asked(await hold.lateMoneyAction({}, form({ id: U(135), amount: "150.000", reference: "TRF-900100", outcome: "refund", sent_on: "2027-01-04", sent_time: "10:00", tz: "Asia/Jakarta", ...o })));
    for (const amount of ["50.000,00", "50000.00", "150.00", "-50000", "50rb", "50k"]) expect([await give({ amount }), await give({ min_spend: amount }), await late({ amount })], amount).toEqual([false, false, false]);
    for (const amount of ["50.000", "50000", "Rp 50.000"]) expect([await give({ amount }), await give({ min_spend: amount }), await late({ amount })], amount).toEqual([true, true, true]);
    expect([await late({ sent_on: "2027-02-30" }), await late({ sent_on: "2027-02-28" })]).toEqual([false, true]);
    quiet.mockRestore();
  });
  it("a time zone that is only a word of the language falls back instead of breaking the page", async () => {
    expect(await jadwal.rescheduleAction({}, form({ id: U(135), start: "2027-01-05T03:00:00Z", shown: "none", tz: "toString" }))).toMatchObject({ error: expect.any(String) });
    expect(await jadwal.slotsAction({}, form({ branch: U(133), version: U(134), date: "2027-01-05", tz: "constructor" }))).toMatchObject({ error: expect.any(String) });
  });
  it("free hours that could not be read say so and ask to try again: a reading stored nothing, so no change is called uncertain (AU-front-18)", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const two = form({ branch: U(133), date: "2027-01-05" });
    for (const v of [U(134), U(136)]) { two.append("version", v); two.append("staff", ""); }
    for (const r of [await jadwal.slotsAction({}, form({ branch: U(133), version: U(134), date: "2027-01-05" })), await jadwal.fitAction({}, two)])
      expect(r).toMatchObject({ error: "Jam kosong belum bisa dimuat. Coba lagi." });
    quiet.mockRestore();
  });
});

// The browser empties a file field after every answer, so after a lost one the receipt is chosen again; a wrong file is refused before the
// database. Second rows in the real database: privacy/second-record.test.ts (Catat Biaya)
describe("a receipt that is no photo and no PDF", () => {
  const wrong = new File(["bukan foto"], "nota.pdf", { type: "application/pdf" }) as unknown as string;
  const cost = { date: "2026-01-05", amount: "250000", funding: "bank", description: "Tagihan internet" };
  const forms: [string, Act, Record<string, string>][] = [
    ["biaya Catat Biaya", biaya.recordAction as Act, { ...cost, branch: U(2), category: U(3) }],
    ["biaya rutin Catat", rutin.confirmAction as Act, { ...cost, cost: U(4), month: "2026-01" }],
    ["kas kecil Isi", kas.moveAction as Act, { branch: U(2), kind: "fill", amount: "1000", date: "2026-12-24" }],
  ];
  it.each(forms)("%s keeps n and marks the file", async (_name, act, fields) => {
    io.blocked = io.stale = false;
    // the module runs, on a database that must not be asked
    io.run = true;
    try { expect(await act({ n: 7 }, form({ ...fields, receipt: wrong }))).toMatchObject({ n: 7, fields: { receipt: expect.any(String) } }); } finally { io.run = false; }
  });
  // "reload to see" and "pick the file again" cannot both be the next step (outside review 018)
  it.each(forms)("%s: a lost answer only says to reload", async (_name, act, fields) => {
    io.blocked = io.stale = false;
    io.throwing = new Error("Connection terminated unexpectedly");
    expect(await act({ n: 7 }, form({ ...fields, receipt: PDF }))).toMatchObject({ n: 7, error: UNSURE });
  });
});

describe("tagihan server without a payment provider", () => {
  it.each(ACTIONS.filter(([name]) => name === "tagihan server Bayar"))("%s keeps n: nothing was asked", async (_name, act, fields) => {
    io.blocked = io.stale = io.port = false;
    try { expect(await act({ n: 7 }, form(fields))).toMatchObject({ n: 7, error: expect.any(String) }); } finally { io.port = true; }
  });
});

// Harga Cabang draws its key in the browser, unless the answer carries `unknown`
describe("Harga Cabang", () => {
  it("a refusal before the database keeps the key; a known answer or a malformed key does not", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const post = (o: Record<string, string> = {}) => harga.setPriceAction({}, form({ item: U(150), branch: U(151), price: "350.000", from: "2027-01-05", reason: "Harga promo", ...o }));
    expect(await post()).toMatchObject({ unknown: true, error: expect.any(String) });
    const wrong: Record<string, string>[] = [{ price: "1.5" }, { price: "9999999999999" }, { reason: "x" }, { reason: "x".repeat(501) }, { branch: "" }];
    for (const bad of wrong) expect(await post(bad), JSON.stringify(bad)).toMatchObject({ unknown: true, error: expect.any(String), values: expect.any(Object) });
    for (const k of ["blocked", "stale"] as const) { io[k] = true; expect(await post(), k).toMatchObject({ unknown: true, error: expect.any(String) }); io[k] = false; }
    expect((await post({ key: "x" })).unknown).toBeUndefined();
    io.throwing = new CommandError("ERR_VERSION_CONFLICT");
    expect((await post()).unknown).toBeUndefined();
    quiet.mockRestore();
  });
});

describe("templat: a wrong or missing authenticator code", () => {
  it.each(ACTIONS.filter(([name]) => name === "templat Simpan Koreksi" || name === "templat Tanda Tangani"))("%s keeps n: the database was not asked", async (_name, act, fields) => {
    io.blocked = io.stale = io.proof = false;
    try {
      expect(await act({ n: 7 }, form(fields))).toMatchObject({ n: 7, error: expect.stringMatching(/kode autentikator/) });
    } finally {
      io.proof = true;
    }
  });
});

// HYG-AUDIT-118: the message is stored, WhatsApp did not answer. Not a success; the kept key only replays it.
describe("pesan: WhatsApp did not answer", () => {
  it.each(ACTIONS.filter(([name]) => name === "pesan Balas" || name === "pesan Templat"))("%s keeps n and does not say it was sent", async (_name, act, fields) => {
    try {
      io.blocked = io.stale = false;
      io.result = { status: "unknown" };
      const r = await act({ n: 7 }, form(fields)) as { n?: number; error?: string; ok?: string };
      expect([r.n, r.ok, r.error]).toEqual([7, undefined, expect.stringMatching(/mungkin sudah terkirim/)]);
      expect(r).toMatchObject({ unanswered: true, values: expect.any(Object) });
      io.result = { status: "sent" };
      expect(await act({ n: 7 }, form(fields))).toMatchObject({ n: 8, ok: expect.stringMatching(/terkirim\.$/) });
      // stored as failed: it surely did not go out, so the typed text stays and the next press is a new message under a fresh key
      for (const [failure, text] of [["refused", /WhatsApp menolak/], ["not_sent", /tidak dapat dihubungi/], [undefined, /tidak terkirim/]] as const) {
        io.result = { status: "failed", failure };
        const f = await act({ n: 7 }, form(fields)) as { ok?: string; unanswered?: true };
        expect(f).toMatchObject({ n: 8, error: expect.stringMatching(text), values: expect.any(Object) });
        expect([f.ok, f.unanswered]).toEqual([undefined, undefined]);
      }
    } finally {
      io.result = undefined;
    }
  });
});

describe("a finance or DP refusal says what is wrong", () => {
  const f = (o: Record<string, string>) => { const x = new FormData(); for (const [k, v] of Object.entries({ key: U(1), ...o })) x.set(k, v); return x; };
  const manual = (amount: string) => f({ date: "2026-01-05", memo: "Koreksi saldo kas", account0: "bank", debit0: amount, account1: "cash_shift", credit1: amount });
  const opening = (amount: string) => f({ starts_on: "2026-01-01", credit: "", source: "Rekening koran akhir bulan", "saldo:bank:-": amount });
  it("the go-live gate is a known answer, not an unknown outcome", async () => {
    io.throwing = new GoLiveBlockedError();
    const settled = await penyerahan.settleAction({}, f({ dispensing: U(41), cause: "never_billed", note: "Pasien pulang tanpa tagihan" }));
    for (const r of [settled, await bukuBesar.manualAction({}, manual("1000")), await mulai.openingAction({}, opening("1000"))]) expect([r.error?.includes("persyaratan dari KlinikMu"), r.n]).toEqual([true, 1]);
  });
  it("an amount with decimals is refused, never read as a hundred times as much; thousand dots are read", async () => {
    io.throwing = new Error("reached the database");
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const expense = (amount: string) => biaya.recordAction({}, f({ branch: U(2), category: U(3), date: "2026-01-05", amount, funding: "bank", description: "Tagihan internet" }));
    const vat = (amount: string) => kewajiban.inputCreditAction({}, f({ period: "2026-01", amount, date: "2026-01-05", reference: "FP-1" }));
    const all = async (amount: string) => (await Promise.all([expense(amount), vat(amount), bukuBesar.manualAction({}, manual(amount)), mulai.openingAction({}, opening(amount))]))
      .map((r) => /belum pasti/.test(r.error ?? ""));
    for (const bad of ["150000.00", "12.50", "1e5"]) expect(await all(bad), bad).toEqual([false, false, false, false]);
    for (const good of ["150000", "150.000", "Rp 150.000"]) expect(await all(good), good).toEqual([true, true, true, true]);
    quiet.mockRestore();
  });
  it("a DP correction whose money is spent: the owner reads that, not a missing right", async () => {
    io.throwing = new DepositError("ERR_BALANCE_INSUFFICIENT", "insufficient");
    expect((await dp.undoAction({}, f({ correction: U(5), reason: "Keliru" }))).error).toContain("Saldo pasien sudah terpakai");
  });
});
