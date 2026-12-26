// The activities of Audit Internal (rulebook 46): the words of each kind and mark, and what the address asks for.
import { type AuditFilterResult, parseAuditFilters } from "../data";
import { UNUSUAL_KINDS, type Unusual, type UnusualKind, type UnusualMark, type UnusualRow } from "../../../../../modules/reporting/review/review";

export const ACTIVITY_TITLE = "Audit Internal";
export const ACTIVITY_PATH = "/audit/internal";

export const KIND_LABEL: Record<UnusualKind, string> = {
  manual_discount: "Diskon manual", listed_price: "Harga lama di daftar", free_treatment: "Tindakan gratis", void: "Tagihan batal", refund: "Refund", balance_payout: "Saldo pasien dibayarkan", write_off: "Hapus buku piutang",
  stock_variance: "Selisih hitung stok", released_unpaid: "Dikerjakan sebelum dibayar", medicine_unpaid: "Obat diserahkan sebelum dibayar", own_decision: "Diputuskan Owner sendiri", deposit_exception: "DP tidak hangus", cash_difference: "Selisih kas", promo: "Kode promo",
  sample: "Tester dan sampel", unbilled_visit: "Kunjungan belum ditagih", visit_no_bill: "Kunjungan ditutup tanpa tagihan", material_over: "Bahan di atas standar", session_no_booking: "Sesi paket tanpa janji",
};
export const MARK_LABEL: Record<UnusualMark, string> = {
  free: "Gratis", half: "Diskon 50% atau lebih", delivered: "Sudah dikerjakan", other_method: "Cara bayar berbeda", short: "Kurang", surplus: "Lebih", clinic: "Kendala klinik", doctor: "Keputusan dokter",
  recounted: "Dihitung ulang", rejected: "Persetujuan ditolak", care: "Perawatan keluhan, tanpa tagihan", corrected: "DP hangus dikoreksi",
  safety: "Alasan keselamatan pasien", complaint: "Karena keluhan atau insiden", transfer: "Kerugian transfer yang ia kirim atau terima", merge: "Kekurangan saldo dari penggabungan yang ia batalkan",
  bill_void: "Tagihannya dibatalkan", examined: "Sudah diperiksa dokter", at_door: "Janji dibuat saat pasien datang", left: "Dicatat pulang sebelum dilayani",
};

// The record's own page, for the kinds that have one both readers of this page may open (tests/reporting/activity-page.test.ts).
const SUBJECT: Partial<Record<NonNullable<UnusualRow["subject"]>, (id: string) => string>> = {
  invoice: (id) => `/kasir/${id}`, refund: (id) => `/piutang/refund/${id}`, stock_count: (id) => `/stok/opname/${id}`, shift: (id) => `/kasir/tutup/${id}`,
  receivable: (id) => `/piutang/${id}`, visit: (id) => `/kasir/kunjungan/${id}`,
};
// The auditor does not open a transfer; the owner does.
export const subjectHref = (r: Pick<UnusualRow, "subject" | "subject_id">, role?: string) => r.subject === "transfer" && role === "owner" && r.subject_id ? `/pembelian/transfer/${r.subject_id}` : (r.subject && r.subject_id ? SUBJECT[r.subject]?.(r.subject_id) : undefined);

export type ActivityQuery = { filters: Extract<AuditFilterResult, { ok: true }>["filters"]; kind: UnusualKind | null; people: boolean };
export type ActivityData = Unusual & { branches: { id: string; name: string }[]; people_view: boolean };
type Search = Record<string, string | string[] | undefined>;

// ?jenis one kind (an unknown one is ignored: all kinds), ?tampil=orang the 30 days per person; period and branch as Audit Internal reads them.
export function parseActivity(sp: Search, now?: Date): { ok: true; query: ActivityQuery } | Extract<AuditFilterResult, { ok: false }> {
  const base = parseAuditFilters(sp, now);
  if (!base.ok) return base;
  const kind = UNUSUAL_KINDS.find((k) => k === sp.jenis) ?? null;
  return { ok: true, query: { filters: base.filters, kind, people: sp.tampil === "orang" } };
}
export const activityHref = (p: { dari?: string; sampai?: string; cabang?: string | null; jenis?: string | null; tampil?: string | null }) => {
  const s = new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => Boolean(e[1])));
  return s.size ? `${ACTIVITY_PATH}?${s}` : ACTIVITY_PATH;
};
