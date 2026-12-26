// Words of Produk Belum Ditagih (0256). Pure; tested in tests/accounting/start-page.test.ts.
import type { HandoverCause, HandoverList } from "../../../../../modules/accounting/ledger/ledger";

export type Cause = HandoverCause;
export const CAUSE: Record<Cause, string> = {
  billed_unlinked: "Sudah ditagih, tetapi belum tertaut", never_billed: "Tidak pernah ditagih", partial_unit: "Sebagian isi kemasan", free_or_lost: "Diberikan gratis atau hilang",
};
export const CAUSE_EFFECT: Record<Cause, string> = {
  billed_unlinked: "Harga modalnya dicatat sebagai beban pokok penjualan, sekali saja. Bila tagihan yang Anda pilih dari kunjungan yang sama, penjualannya ikut dibukukan.",
  never_billed: "Harga modalnya dicatat sebagai beban pokok penjualan. Penjualan tidak ditambahkan.",
  partial_unit: "Harga modal bagian yang diserahkan dicatat sebagai beban pokok penjualan.",
  free_or_lost: "Owner memutuskan di Persetujuan. Bila disetujui, harga modalnya dicatat sebagai barang terbuang.",
};
type Open = HandoverList["open"][number];
/** What finance may choose for one hand-over: only what the database would accept. */
export const causesOf = (h: Pick<Open, "lines" | "visit_open" | "fractional">): Cause[] =>
  [...(h.lines.length > 0 ? ["billed_unlinked" as const] : []), ...(h.visit_open ? [] : ["never_billed" as const]), ...(h.fractional ? ["partial_unit" as const] : []), "free_or_lost"];
