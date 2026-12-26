// Ekspor (Keuangan) hub, pure (19 §2.12 "Sub-ledger CSV, komisi per penerima, jurnal (setelah posting map ditandatangani)", UX-22 ▸ Ekspor;
// HYG-NAV-2). The exports exist as route handlers; this module names them with their gate status. The database is the gate (each route
// refuses and audits); the hub only explains what is open.
import { type AnyLedger, EXPORT_KINDS, type ExportKind } from "../../../../modules/accounting/subledgers/subledgers";
import { LEDGER } from "../kewajiban/labels";
import type { Period } from "../period";

export const SET_LABEL: Record<string, string> = {
  payments: "Pembayaran", invoice_lines: "Baris tagihan", commissions: "Komisi", stock: "Mutasi stok",
};
export const exportLabel = (k: ExportKind) => (SET_LABEL[k] ?? LEDGER[k as AnyLedger] ?? k);

// Every download carries the period the page shows (UX4C-06).
export const subledgerHref = (k: ExportKind, p: Period) => `/keuangan/kewajiban/ekspor?${new URLSearchParams({ jenis: k, dari: p.from, sampai: p.to })}`;
export const journalHref = (p: Period) => `/keuangan/buku-besar/ekspor?${new URLSearchParams({ dari: p.from, sampai: p.to })}`;
export const fileHref = (month: string) => `/keuangan/ekspor/berkas?${new URLSearchParams({ bulan: month })}`; // MF-9
export const batchHref = (id: string) => `/komisi/batch/${id}/ekspor`;

export type JournalGate = { kind: "open" } | { kind: "blocked"; reason: string; unblock: string; href?: string } | { kind: "unknown" };
// The journal export opens once the account mapping (the compliance obligation posting_map_signoff) is approved and the books are activated.
export function journalGate(s: { map_signed: boolean; activated: boolean } | null): JournalGate {
  if (!s) return { kind: "unknown" };
  if (!s.map_signed) {
    return { kind: "blocked", reason: "Ekspor jurnal terkunci sampai pemetaan akun disetujui penanggung jawab keuangan klinik", unblock: "Keuangan atau Owner membaca dan menandatangani usulan pemetaan akun di Kepatuhan",
      href: "/kepatuhan/posting_map_signoff" };
  }
  if (!s.activated) {
    return { kind: "blocked", reason: "Ekspor jurnal terkunci: buku besar belum diaktifkan",
      unblock: "Owner memulai buku resmi setelah saldo awal disetujui", href: "/keuangan/buku-besar/mulai" };
  }
  return { kind: "open" };
}
// Commission batches export per recipient once submitted (pending approval, approved or paid; 0102).
export const exportableBatch = (state: string) => state !== "draft";
export const ALL_KINDS = EXPORT_KINDS;
export const EXPORT_GROUPS: { label: string; kinds: ExportKind[] }[] = [
  { label: "Pembayaran, kas dan bank", kinds: ["payments", "cash_bank", "gateway_clearing", "inter_branch"] },
  { label: "Tagihan dan piutang", kinds: ["invoice_lines", "receivables"] },
  { label: "Kewajiban ke pasien", kinds: ["paid_not_delivered", "package_liability", "patient_balance", "booking_dp"] },
  { label: "Komisi, pajak dan stok", kinds: ["commissions", "commission_payable", "staff_receivable", "vat", "stock"] },
];
