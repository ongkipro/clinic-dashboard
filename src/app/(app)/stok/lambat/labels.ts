import type { SlowAction, SlowRow } from "../../../../modules/inventory/slow";

export const ACTION: Record<SlowAction, { label: string; help: string }> = {
  first: { label: "Dahulukan", help: "Manajer diberi tahu supaya barang ini dipakai atau ditawarkan lebih dulu." },
  send: { label: "Kirim ke Cabang", help: "Dicatat di sini, lalu dikirim lewat Kirim Transfer." },
  return: { label: "Retur", help: "Pemasok masih menerima batch ini. Dicatat di sini, lalu dikembalikan lewat Catat Retur." },
  promo: { label: "Usulkan Promo", help: "Marketing menerima usulan ini di Kode Promo." },
  leave: { label: "Biarkan", help: "Tidak ada yang dilakukan sampai tanggal di bawah." },
};
/** The chips: what is ending, and how long goods stand still. */
export const VIEWS = [
  { key: "perlu", label: "Perlu diputuskan", has: (r: SlowRow) => r.left_over > 0 || r.idle >= 90 },
  { key: "kedaluwarsa", label: "Tidak habis sebelum kedaluwarsa", has: (r: SlowRow) => r.left_over > 0 },
  { key: "30", label: "Diam 30 hari", has: (r: SlowRow) => r.idle >= 30 },
  { key: "60", label: "Diam 60 hari", has: (r: SlowRow) => r.idle >= 60 },
  { key: "90", label: "Diam 90 hari", has: (r: SlowRow) => r.idle >= 90 },
] as const;
