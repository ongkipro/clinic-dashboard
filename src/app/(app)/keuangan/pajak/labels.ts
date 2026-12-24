// Labels of Pajak ▸ Coretax (UX-22 ▸ Pajak; T-106). Clinic glossary; no store words. The DJP import formats behind each document (kept here
// for support, not shown to staff, F1-17): retail = RetailInvoiceBulk (Lampiran I.A.5, I.A.9, I.B); faktur = TaxInvoiceBulk with an empty
// ListOfTaxInvoice; retur = OutputSpecialDocReturn; pembatalan = the clinic's own register (no DJP format).
import { LIMIT_REACHED } from "../export-refusal";
import type { DocKind, Refusal } from "../../../../modules/accounting/coretax/coretax";

export const DOC: Record<DocKind, { title: string; file: string; detail: string }> = {
  retail: { title: "Faktur digunggung (konsumen akhir)", file: "coretax-digunggung",
    detail: "Berkas impor Coretax untuk faktur digunggung: satu baris per item tagihan yang dibayar atau diberikan di masa ini, mana yang lebih dulu, sebagai konsumen akhir tanpa identitas pasien. DP memakai nomor struknya." },
  faktur: { title: "Faktur atas NPWP atau NIK", file: "coretax-faktur",
    detail: "Untuk pasien atau perusahaan yang meminta faktur atas NPWP/NIK-nya. Klinik belum mencatat identitas pajak itu, jadi berkas ini tidak berisi faktur." },
  retur: { title: "Retur pajak keluaran", file: "coretax-retur",
    detail: "Berkas impor Coretax untuk retur: satu baris per refund yang dibayar atau item yang PPN-nya turun di masa ini, merujuk nomor tagihan asal." },
  pembatalan: { title: "Daftar pembatalan", file: "coretax-pembatalan",
    detail: "Item tagihan yang sudah dilaporkan di bulan terbitnya lalu dibatalkan di masa ini. Batalkan manual di Coretax memakai nomor seri yang tercantum. Ini daftar internal klinik, bukan format impor DJP." },
};
export const REFUSED: Record<Refusal, string> = {
  bad_period: "Masa pajak belum benar",
  future_period: "Masa pajak belum berjalan",
  npwp_missing: "NPWP klinik belum diisi",
  not_pkp: "Klinik bukan PKP pada masa ini",
  gate_closed: "Aturan pajak belum disetujui",
  discount_pending: "Masih ada diskon manual yang menunggu persetujuan",
  bounds_exceeded: "Dokumen melebihi batas yang didukung (1.000.000 baris atau DPP/PPN Rp1.000.000.000.000.000)",
  empty: "Tidak ada baris untuk dokumen ini pada masa ini",
};
// Why Ekspor Coretax was refused, on the page the export route returns to (?ekspor=): the database's reasons, and the route's own.
export const EXPORT_REFUSAL: Record<string, string> = {
  ...Object.fromEntries(Object.entries(REFUSED).map(([k, why]) => [k, `Ekspor tidak dibuat. ${why}.`])),
  isian: "Ekspor tidak dibuat. Masa pajak atau dokumennya tidak benar.",
  akses: "Ekspor tidak dibuat. Hanya Owner dan Keuangan yang dapat mengunduh dokumen ini.",
  data: "Ekspor tidak dibuat. Data tidak ditemukan. Muat ulang halaman, lalu coba lagi.",
  batas: LIMIT_REACHED,
};
export const rp = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "");
export const masa = (p: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${p}-01T00:00:00Z`));
export const when = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso));
// "2026-12-01" → "1 Des 2026"
export const dayLabel = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
