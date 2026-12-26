// Rekonsiliasi (UX-22 ▸ Rekon, PR-34; T-108) view model: copy and props for the presentational view (view.tsx). The report comes from
// the pure engine (src/modules/accounting/recon); references and drill-down hrefs are supplied by the caller (page.tsx at wiring).
// Amounts are integer rupiah; a cell the engine could not compute is "Belum tersedia", never Rp0. No clinical content: document
// references, branch names, days and amounts only.
import type { ListState } from "../../../../components/templates/templates";
import type { CellStatus, Item, ItemKind, Metric, ReconReport, Ref, Verdict } from "../../../../modules/accounting/recon/recon";

export type ScreenState<D> = Exclude<ListState, { kind: "rows" }> | { kind: "ready"; data: D };
export type Scope = { branches: { id: string; name: string }[]; branch: string | null; from: string; to: string; action: string; period: string; today?: string };
export type RekonProps = {
  scope: Scope;
  hrefFor: (ref: Ref) => string | undefined; // drill-down to the source document; undefined = no page yet (no link rendered)
  ledgerHref: string; // Buku Besar for the period
  payoutHref?: string; // Mutasi Pembayaran for the period, where finance takes back a payout typed wrong (finance only)
  state: ScreenState<ReconReport>;
  as?: "main" | "section";
};

export const UNAVAILABLE = "Belum tersedia";
export const STATUS: Record<CellStatus, { label: string; tone: "success" | "danger" | "warning" | "neutral" }> = {
  cocok: { label: "Cocok", tone: "success" },
  selisih: { label: "Selisih", tone: "danger" },
  menunggu: { label: "Menunggu masuk buku besar", tone: "warning" },
  waktu: { label: "Beda periode buku", tone: "neutral" },
  tidak_tersedia: { label: UNAVAILABLE, tone: "neutral" },
};
export const KIND: Record<ItemKind, string> = {
  missing: "Belum masuk buku besar",
  stuck: "Gagal masuk buku besar",
  queued: "Dalam antrean buku besar",
  orphan: "Ada di buku besar, tidak ada di operasional",
  amount: "Jumlah berbeda",
  placement: "Tanggal atau cabang berbeda",
  timing: "Dibukukan di periode lain",
};
// What to do about each kind, under its heading.
export const HELP: Record<ItemKind, string> = {
  missing: "Sudah terjadi di klinik, belum ada jurnalnya dan belum di antrean. Produk yang ditagih tanpa tertaut ke penyerahannya diselesaikan di Produk Belum Ditagih. Yang lain: kalau besok masih ada di sini, hubungi KlinikMu.",
  stuck: "Sudah dicoba berulang kali dan tidak akan masuk sendiri. Hubungi KlinikMu.",
  queued: "Biasanya masuk sendiri dalam beberapa menit. Kalau besok masih ada di sini, hubungi KlinikMu.",
  orphan: "Ada jurnalnya, tetapi dokumennya tidak berlaku lagi di operasional. Hubungi KlinikMu.",
  amount: "Buka dokumennya dan bandingkan dengan jurnalnya di Buku Besar.",
  placement: "Tercatat di hari atau cabang lain, atau jurnal pembatalannya belum ada. Kalau besok masih ada di sini, hubungi KlinikMu.",
  timing: "Bulan asalnya sudah dikunci, jadi dibukukan di bulan berikutnya. Tidak ada yang perlu dikerjakan.",
};
export const VERDICT: Record<Verdict, { label: string; tone: "success" | "danger" | "warning" | "neutral" }> = {
  bersih: { label: "Semua cocok", tone: "success" },
  ada_selisih: { label: "Ada selisih", tone: "danger" },
  menunggu_posting: { label: "Menunggu masuk buku besar", tone: "warning" },
  ada_pengecualian: { label: "Ada pengecualian", tone: "warning" },
  tidak_lengkap: { label: "Belum lengkap", tone: "neutral" },
};
export type { Metric };

const idr = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
export const rp = (n: number) => idr.format(n).replace(/\s/g, "").replace("-", "−");
export const signed = (n: number) => (n === 0 ? "Rp0" : `${n < 0 ? "−" : "+"}${rp(Math.abs(n))}`);
export const amount = (n: number | null) => (n === null ? "-" : rp(n));
export const day = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
export const period = (p: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${p}-01T00:00:00Z`));

// One line of explanation per item, the reference first (Scenario PR-34: "the difference is listed with the payment reference").
// A document the books cannot tie to one bill (a visit with two of them) is named by its kind and the end of its id.
const DOC: Record<string, string> = { treatment_execution: "Tindakan", package_session: "Sesi paket", package_session_reversed: "Sesi paket dibatalkan", session_vat: "PPN sesi paket", dispensing: "Produk diserahkan",
  consultation_fee: "Biaya konsultasi", refund: "Refund", booking_deposit: "DP dikembalikan", receivable: "Piutang", write_off: "Hapus buku" };
export const refName = (i: Item) => i.ref.label.replace(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{4}([0-9a-f]{8})$/i, (_, end: string) => `${DOC[i.ref.kind] ?? "Dokumen"} ${end.toUpperCase()}`);
export function explain(i: Item): string {
  if (i.kind === "timing") return `${refName(i)} · ${KIND.timing}: ${period(i.bookedPeriod ?? "")} (bulan asal dikunci)`;
  return `${refName(i)} · ${KIND[i.kind]} · ${signed(i.difference)}`;
}
