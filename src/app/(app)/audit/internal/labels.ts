// Labels and copy for /audit/internal (UX-53, PR-63, PR-72).
import { ROLE_LABEL } from "../../../../components/shell/nav";

export const AUDIT_INTERNAL_TITLE = "Audit Internal";
export const AUDIT_DETAIL_TITLE = "Rincian Audit";
export const AUDIT_DETAIL_PATH = "/audit/internal/rincian";

export const STOCK_COUNT_DAYS = 60; // stock_count_list (0077)
export const STOCK_COUNT_WINDOW_NOTE = `Hitung stok ${STOCK_COUNT_DAYS} hari terakhir`;

const nf = new Intl.NumberFormat("id-ID");

export function rp(amount: number): string {
  return `${amount < 0 ? "−" : ""}Rp${nf.format(Math.abs(amount))}`;
}

/** Cash short and cash over apart (never one less the other): "Kurang Rp75.000, lebih Rp170.588". */
export const overShort = (c: { over: number; short: number }) =>
  c.short && c.over ? `Kurang ${rp(c.short)}, lebih ${rp(c.over)}` : c.short ? `Kurang ${rp(c.short)}` : c.over ? `Lebih ${rp(c.over)}` : rp(0);

const day = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const formatDay = (iso: string) => day.format(new Date(`${iso}T00:00:00Z`));

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(new Date(iso)) + " WIB";
}

export const DISCOUNT_STATE_LABELS: Record<string, string> = {
  within_limit: "Dalam batas",
  pending: "Menunggu persetujuan",
  approved: "Disetujui",
  rejected: "Ditolak",
  cancelled: "Dibatalkan",
};

export const REFUND_STATE_LABELS: Record<string, string> = {
  requested: "Menunggu",
  pending: "Menunggu",
  approved: "Disetujui",
  paid: "Dibayar",
  rejected: "Ditolak",
  cancelled: "Dibatalkan",
  failed: "Gagal",
};

// Where a refund went (P02, P05): money leaves in cash, by transfer or both; not paid yet, only that it will be money.
const PAID_BY: Record<string, string> = { cash: "Tunai", transfer: "Transfer", split: "Tunai dan transfer" };
export const refundTo = (r: { destination: string; paidMethod: string | null }) => (r.destination !== "cash" ? "Saldo" : PAID_BY[r.paidMethod ?? ""] ?? "Uang");

// One role vocabulary for the app (nav.ts is canonical, D-36).
export const roleLabel = (r: string | null | undefined) => (r ? ((ROLE_LABEL as Record<string, string>)[r] ?? r) : "Peran tidak tercatat");
