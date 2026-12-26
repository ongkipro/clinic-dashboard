// Labels of Jurnal & Buku Besar (UX-22 ▸ Buku Besar; T-105). Clinic glossary; no store words. Statements are generic by class (not SAK-labelled).
import { canSee, type Seg } from "../../pembelian/labels";
import { LIMIT_REACHED } from "../export-refusal";
import type { AccountClass, Entry, LedgerBehind, LedgerDocument, LedgerStatus } from "../../../../modules/accounting/ledger/ledger";

export const CLASS: Record<AccountClass, string> = { asset: "Aset", liability: "Kewajiban", equity: "Ekuitas", revenue: "Pendapatan", expense: "Beban" };
// Where the money of a period came from or went to, by the class of the other account (ledger_report's cash_flow).
export const CASH_FROM: Record<AccountClass, string> = { liability: "Dari pasien, ke pemasok, komisi dan pajak", asset: "Piutang yang dibayar dan pembelian aset", equity: "Modal pemilik",
  revenue: "Pendapatan yang langsung diterima", expense: "Biaya yang langsung dibayar" };
export const KIND: Record<Entry["kind"], string> = { auto: "Otomatis", manual: "Manual", reversal: "Pembalik" };
export const EVENT: Record<string, string> = {
  PaymentAllocated: "Pembayaran dialokasikan", TreatmentFinished: "Tindakan selesai", SessionRedeemed: "Sesi paket digunakan", ConsultationFeeCharged: "Biaya konsultasi",
  ProductHandedOver: "Produk diserahkan", MedicationDispensed: "Obat resep diserahkan", StockSampled: "Sampel dipakai", StockTakenOut: "Barang rusak atau dipakai klinik", MedicineCompounded: "Obat racikan dibuat", BalanceToppedUp: "Isi saldo", BalanceMoved: "Pindah ke saldo", ReceivableCreated: "Piutang dibuat",
  ReceivableCollected: "Piutang dilunasi", ReceivableWrittenOff: "Piutang dihapusbukukan", BookingDepositReceived: "DP diterima", BookingDepositApplied: "DP diterapkan",
  BookingDepositForfeited: "DP hangus", BookingDepositRefunded: "DP dikembalikan", RefundPaid: "Refund dibayar", ProductReturned: "Produk dikembalikan",
  StockConsumed: "Bahan dipakai", StockWasted: "Bahan terbuang", CommissionAccrued: "Komisi didapat", CommissionAdjusted: "Komisi dikoreksi", PaySheetApproved: "Rekap Bayaran disetujui", PaySheetPaid: "Rekap Bayaran dibayar", CommissionPaid: "Komisi dibayar",
  StockTransferred: "Transfer stok antarcabang", GoodsReceived: "Barang diterima", GoodsReceiptReversed: "Penerimaan dikoreksi", SupplierInvoiceRecorded: "Tagihan pemasok", ExpenseRecorded: "Biaya dicatat",
  ExpenseReversed: "Biaya dibatalkan", SupplierPaymentAllocated: "Pembayaran pemasok", SupplierPaymentReversed: "Pembayaran pemasok dibatalkan", SupplierAdvancePaid: "Uang muka ke pemasok",
  SupplierReturned: "Retur ke pemasok", SupplierCreditApplied: "Nota kredit pemasok", InvoiceVoided: "Tagihan dibatalkan", SupplierInvoiceReversed: "Tagihan pemasok dibatalkan",
  SupplierCreditReversed: "Nota kredit dibatalkan", ManualJournalPosted: "Jurnal manual", ManualJournalReversed: "Jurnal manual dibalik", GatewaySettlementReceived: "Setoran QRIS/EDC", GatewaySettlementReversed: "Setoran QRIS/EDC dibatalkan",
  PackageExpired: "Paket kedaluwarsa", PackageCancelled: "Paket dibatalkan", PackageRestored: "Sesi paket dipulihkan", SessionReversed: "Sesi paket dikoreksi",
  StockReceived: "Stok masuk", StockAdjusted: "Stok disesuaikan", StockDisposed: "Stok dimusnahkan",
  SupplierCreditWrittenOff: "Tagihan ke pemasok dihapus", SupplierCreditNoteRecorded: "Selisih nota kredit pemasok", SupplierCreditRefunded: "Uang kembali dari pemasok",
  SupplierCreditRefundReversed: "Uang kembali dari pemasok dibatalkan", HandoverSettled: "Produk tanpa tagihan diselesaikan", VatInputCredited: "PPN masukan dikreditkan",
  BalanceUsedElsewhere: "Saldo dipakai di cabang lain", LedgerOpened: "Saldo awal buku resmi", LedgerOpeningCorrected: "Koreksi saldo awal",
  BalanceVatMoved: "PPN atas saldo pasien",
  CommissionTaxCorrected: "Pajak komisi dikoreksi", PaymentMethodCorrected: "Metode pembayaran dikoreksi",
  StaffDebtDecided: "Keputusan utang staf", CashMoved: "Uang kas dipindahkan", CashDifferenceApproved: "Selisih kas disetujui",
  OpeningImportApplied: "Saldo awal diimpor", OpeningImportReversed: "Impor saldo awal dibatalkan",
};
// Why Ekspor Jurnal was refused, on the page the export route returns to (?ekspor=).
export const EXPORT_REFUSAL: Record<string, string> = {
  isian: "Ekspor tidak dibuat: periodenya tidak benar. Pilih periode paling lama 366 hari, lalu coba lagi.",
  akses: "Ekspor tidak dibuat: hanya Keuangan yang dapat mengekspor jurnal.",
  data: "Ekspor tidak dibuat: data tidak ditemukan. Muat ulang halaman, lalu coba lagi.",
  pemetaan: "Ekspor tidak dibuat: pemetaan akun belum disetujui penanggung jawab keuangan klinik.",
  aktivasi: "Ekspor tidak dibuat: buku resmi belum dimulai, atau periodenya sebelum buku resmi dimulai.",
  tunggu: "Ekspor tidak dibuat: masih ada jurnal otomatis yang menunggu. Coba lagi sebentar.",
  batas: LIMIT_REACHED,
};
const N = new Intl.NumberFormat("id-ID");
/** Postings that used all their tries (ledger_behind): the clinic cannot repair them. */
export const stuckText = (n: number) => `${N.format(n)} transaksi gagal berulang kali dan tidak akan masuk sendiri. Hubungi KlinikMu.`;
/** One line under the state of the books: what they still miss. Null: nothing waits. It counts all branches, whatever branch is shown. */
export function behindText(b: LedgerBehind | null): string | null {
  if (!b) return "Belum bisa dibaca apakah masih ada transaksi yang belum masuk buku besar. Muat ulang halaman.";
  if (b.waiting === 0) return null;
  return `${N.format(b.waiting)} catatan transaksi dari semua cabang belum masuk buku besar, jadi angka di halaman ini belum lengkap. ${b.stuck === 0 ? "Biasanya masuk sendiri dalam beberapa menit."
    : `${b.stuck >= b.waiting ? "Semuanya" : `${N.format(b.stuck)} di antaranya`} gagal berulang kali dan tidak akan masuk sendiri. Hubungi KlinikMu.`}`;
}
// The books write "Kewajiban kontrak — paket"; the screen says it with a colon. The stored name does not change.
export const account = (name: string) => name.replace(" — ", ": ");
export const eventLabel = (e: string) => EVENT[e] ?? e;
// The document behind an entry: its name and number, and its record. Open to owner, finance and auditor, but for the parts of Pembelian that
// a role does not have (finance has Utang alone): then the number stands without a link.
const DOCUMENT: Record<LedgerDocument["kind"], [name: string, path: string | null, part?: Seg]> = {
  receipt: ["Struk", "/kasir/struk"], invoice: ["Tagihan", "/kasir"], refund: ["Refund", "/piutang/refund"], receivable: ["Piutang", "/piutang"], expense: ["Biaya", "/keuangan/biaya"],
  goods_receipt: ["Penerimaan", "/pembelian/penerimaan", "penerimaan"], supplier_invoice: ["Faktur", "/pembelian/utang", "utang"], transfer: ["Transfer stok", "/pembelian/transfer", "transfer"], stock_count: ["Stok opname", "/stok/opname"],
  payout_batch: ["Batch komisi", "/komisi/batch"], shift: ["Shift kasir", "/kasir/tutup"], settlement: ["Setoran", null], cash_move: ["Bukti", null],
};
export function documentOf(d: LedgerDocument | null | undefined, role: string): { text: string; href?: string } | null {
  if (!d) return null;
  const [name, path, part] = DOCUMENT[d.kind];
  return { text: d.number ? `${name} ${d.number}` : name, ...(path && d.id && (!part || canSee(role, part)) ? { href: `${path}/${d.id}` } : {}) };
}
export const entryHref = (id: string) => `/keuangan/buku-besar/jurnal/${id}`;
export const accountHref = (key: string, f: { from: string; to: string; branch: string | null }, hal?: number) =>
  `/keuangan/buku-besar/akun/${key}?${new URLSearchParams({ dari: f.from, sampai: f.to, ...(f.branch ? { cabang: f.branch } : {}), ...(hal && hal > 1 ? { hal: String(hal) } : {}) })}`;
/** The day a counter entry gets when nobody picks one: the journal's own day, or today when that month is locked. */
export const reversalDay = (e: Pick<Entry, "business_date">, locked: readonly string[], today: string) => (locked.includes(e.business_date.slice(0, 7)) ? today : e.business_date);
// The books' status line (Panel 2 G4 / E1–E2): official only after 0261's start. The map version id is for support, not the sentence (F1-17).
export function statusText(s: LedgerStatus): { title: string; detail: string; version: string } {
  if (s.activated) {
    const since = s.starts_on ? `Berjalan sejak ${day(s.starts_on)}.` : "Jurnal otomatis memakai pemetaan akun yang sudah disetujui.";
    return { title: "Buku resmi", detail: s.map_signed ? since : `${since} Pemetaan akun yang baru belum disetujui, jadi ekspor jurnal terkunci.`, version: s.map_version };
  }
  const why = s.map_signed ? "Pemetaan akun sudah disetujui, dan Owner belum memulai buku resmi." : "Pemetaan akun belum disetujui penanggung jawab keuangan klinik.";
  return { title: "Pratinjau, bukan buku resmi", detail: `${why} Angkanya sementara.`, version: s.map_version };
}
// "2026-12" → "Des 2026" (a period code next to a formatted date reads as a code)
export const month = (ym: string) => new Intl.DateTimeFormat("id-ID", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${ym.slice(0, 7)}-01T00:00:00Z`));
export const rp = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "").replace("-", "−");
export const day = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
