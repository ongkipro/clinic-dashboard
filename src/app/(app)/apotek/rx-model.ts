// Resep Berlanjut and Racikan (P17): what the pages say about a prescription that still has medicine to take. Pure.
import type { PickupBlocker, PickupRow } from "../../../modules/pharmacy/pickups";

export const MAX_INGREDIENTS = 12;
export const KIND_LABEL = { rest: "Sisa", repeat: "Ulang" } as const;
export const PICKUP_BLOCKER: Record<PickupBlocker, { label: string; next: string }> = {
  prescription_unsigned: { label: "Resep belum ditandatangani", next: "Dokter menandatangani resep di Pemeriksaan." },
  copy_closed: { label: "Ditutup, beli di tempat lain", next: "Pasien memakai salinan resepnya di apotek lain." },
  all_taken: { label: "Sudah diambil semua", next: "Pasien perlu resep baru dari dokter." },
  prescription_expired: { label: "Resep sudah lewat masa berlaku", next: "Pasien perlu resep baru dari dokter." },
  ask_doctor: { label: "Kembali ke dokter", next: "Pasien menyebut perubahan, misalnya alergi baru, hamil, atau keluhan. Dokter sudah diberi tahu dan menulis resep baru bila perlu." },
  still_waiting: { label: "Sedang diproses", next: "Selesaikan pengambilan yang sekarang dulu." },
  refund_first: { label: "Sudah dibayar, belum diserahkan", next: "Obat ini pernah ditagih lalu dibatalkan di apotek. Kasir mengembalikan uangnya dulu, baru obatnya dapat diminta lagi." },
  broken_quantity: { label: "Sisanya bukan bilangan bulat", next: "Pasien perlu resep baru dari dokter." },
};
/** "Ulang ke-1 dari 2" or "Sisa 6 tablet": what the patient may still take. */
export const roundText = (x: Pick<PickupRow, "kind" | "round" | "repeats" | "handed">) => (x.kind === "repeat" ? (x.round > x.repeats ? "Semua sudah diambil" : `Ulang ke-${x.round} dari ${x.repeats}`) : Number(x.handed) > 0 ? "Sisa pengambilan sebelumnya" : "Belum diambil");
/** iter, det and nedet as Indonesian pharmacies write them, with the amount when only a part was handed over. */
export function handedText(i: { quantity: number; handed: boolean; handed_quantity?: number; repeats: number }, amount: (n: number) => string): string {
  const micro = (n: number) => Math.round(Number(n) * 1_000_000); // whole millionths: 0.3 / 0.1 is not 3 in floating point
  const got = micro(i.handed_quantity ?? (i.handed ? i.quantity : 0));
  const each = micro(i.quantity);
  if (got <= 0) return "nedet (belum diserahkan)";
  const rounds = Math.floor(got / each);
  const rest = got - rounds * each;
  const part = `${amount(rest / 1_000_000)} dari ${amount(each / 1_000_000)}`;
  if (rest > 0) return rounds > 0 ? `det ${rounds}, lalu diserahkan sebagian: ${part}` : `diserahkan sebagian: ${part}`;
  return i.repeats > 0 ? `det ${rounds} (sudah diserahkan ${rounds} dari ${i.repeats + 1} kali)` : "det (sudah diserahkan)";
}
