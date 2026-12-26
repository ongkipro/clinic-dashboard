// Words of Mulai Buku Resmi (0261). Pure; tested in tests/accounting/start-page.test.ts.
import type { LedgerStart, StartBlock } from "../../../../../modules/accounting/start/start";

export const BLOCK: Record<StartBlock, string> = {
  start_date: "Pilih bulan yang sudah berjalan, paling jauh 11 bulan ke belakang.",
  period_locked: "Bulan itu sudah dikunci. Pilih bulan setelah bulan terakhir yang dikunci.",
  old_map: "Sebagian jurnal bulan itu memakai pemetaan akun lama. Pilih bulan berikutnya.",
  postings_waiting: "Masih ada jurnal otomatis yang menunggu. Tunggu sebentar, lalu muat ulang halaman. Kalau besok masih ada, hubungi KlinikMu.",
  lists_differ: "Stok atau pemasok di jurnal belum sama dengan daftarnya. Selesaikan selisihnya dulu.",
  map_unsigned: "Pemetaan akun belum disetujui penanggung jawab keuangan klinik.",
  no_opening: "Saldo awal untuk bulan itu belum disiapkan.",
  opening_changed: "Angka di daftar berubah sejak saldo awal disimpan. Keuangan menyimpan ulang, lalu saldo awal disetujui lagi.",
  opening_unsigned: "Saldo awal belum disetujui penanggung jawab keuangan klinik.",
};
export type Step = { id: string; label: string; done: boolean; detail: string; href?: string };
const ORDER: StartBlock[] = ["start_date", "period_locked", "old_map", "postings_waiting", "lists_differ"];
/** The road to the official books, in the order it is walked. */
export function steps(s: Pick<LedgerStart, "block" | "map_signed" | "opening_signed" | "draft" | "starts_on" | "waiting" | "differences">): Step[] {
  const data = s.block !== null && ORDER.includes(s.block) ? s.block : null;
  const prepared = s.draft?.starts_on === s.starts_on && s.block !== "opening_changed";
  return [
    { id: "peta", label: "Pemetaan akun disetujui", done: s.map_signed, detail: s.map_signed ? "Sudah disetujui." : "Baca dan tanda tangani usulannya di Kepatuhan.", href: "/kepatuhan/posting_map_signoff" },
    { id: "data", label: "Jurnal lengkap dan sama dengan daftar", done: data === null && s.waiting === 0 && s.differences.length === 0, detail: data ? BLOCK[data] : "Tidak ada jurnal yang menunggu dan tidak ada selisih." },
    { id: "saldo", label: "Saldo awal disiapkan Keuangan", done: prepared, detail: prepared ? "Sudah disimpan." : s.block === "opening_changed" ? BLOCK.opening_changed : "Keuangan mengisi saldo kas dan bank di halaman ini, lalu menyimpannya." },
    { id: "akuntan", label: "Saldo awal disetujui", done: prepared && s.opening_signed, detail: prepared && s.opening_signed ? "Sudah disetujui." : "Tanda tangani angka yang disimpan di Kepatuhan.", href: "/kepatuhan/ledger_opening_signoff" },
    { id: "mulai", label: "Owner memulai buku resmi", done: false, detail: "Sekali saja, dan tidak dapat dibatalkan." },
  ];
}
/** The amount as people say it: a debt is not a minus. */
export const natural = (l: { class: string; amount: number }) => (l.class === "asset" ? l.amount : -l.amount);
/** A correction of the opening: more of a debt or of capital stands on the credit side, more of an asset on the debit side. */
export function correctionLines(cls: string, more: boolean, account: string, branchId: string | null, amount: number) {
  const debit = (cls === "asset") === more;
  return [{ account, branchId, ...(debit ? { debit: amount } : { credit: amount }) }, { account: "opening_balance_equity", branchId, ...(debit ? { credit: amount } : { debit: amount }) }];
}
export const field = (account: string, branch: string | null) => `saldo:${account}:${branch ?? "-"}`;
