// Sisa Bahan copy: conditions and results in clinic words, quantities and times as the room reads them.
import type { LeftoverMove, ReturnBlock } from "../../../../modules/inventory/materials/leftovers";
import { momentAt } from "../../branch-time";
import { formatQtyId, qtyFits } from "../../../../modules/import/sheet";

export const CONDITION_LABEL = { unopened: "Belum dibuka", opened: "Sudah dibuka", damaged: "Rusak" } as const;
export const CONDITION_NOTE = {
  unopened: "Kemasan utuh. Apoteker menerimanya kembali ke stok setelah diperiksa.",
  opened: "Tidak kembali ke stok. Apoteker yang membuangnya.",
  damaged: "Tidak kembali ke stok. Apoteker yang membuangnya.",
} as const;
export const BLOCK_LABEL: Record<ReturnBlock, string> = {
  damaged: "Rusak, jadi tidak kembali ke stok.",
  opened: "Sudah dibuka, jadi tidak kembali ke stok.",
  part_vial: "Hanya sebagian isi vial, artinya vial sudah dibuka. Tidak kembali ke stok.",
  not_sealed: "Kemasan utuh batch ini di ruang tidak cukup, artinya vial sudah dibuka. Tidak kembali ke stok.",
  recalled: "Batch ini ditarik. Tidak kembali ke stok.",
  quarantined: "Batch ini dikarantina. Tidak kembali ke stok selama ditahan.",
  temperature_excursion: "Batch ini ditahan karena suhu menyimpang. Tidak kembali ke stok selama ditahan.",
  expired: "Batch ini sudah kedaluwarsa. Tidak kembali ke stok.",
};
export const amount = (n: number, unit: string) => `${formatQtyId(n) || "0"} ${unit}`;
export const when = (iso: string, tz = "Asia/Jakarta") => momentAt(iso, tz);
export const day = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
export const moveLabel = (m: LeftoverMove) => {
  if (m.kind === "waste") return "Dibuang di ruang";
  const c = CONDITION_LABEL[m.condition ?? "unopened"].toLocaleLowerCase("id");
  return m.state === "pending" ? `Dikembalikan (${c}), menunggu apoteker` : m.state === "usable" ? `Dikembalikan (${c}), diterima ke stok` : `Dikembalikan (${c}), dibuang apoteker`;
};

export type AskedLine = { name: string; unit: string; typed: string; condition?: keyof typeof CONDITION_LABEL };
/** What the form asks before it discards: what is discarded and what goes back. Null when an amount or a condition is missing or wrong, read by the
 *  rule of the action (qtyFits): then there is no question, and the refusal says what to repair. More than is left still asks: only the database knows. */
export function discardQuestion(waste: AskedLine[], back: AskedLine[]): string | null {
  if (![...waste, ...back].every((l) => qtyFits(l.typed, Infinity)) || back.some((l) => !l.condition)) return null;
  const said = (l: AskedLine) => `${l.name} · ${l.typed.trim()} ${l.unit}`;
  return `Buang ${waste.map(said).join(", ")}? Stok berkurang dan tidak dapat dikembalikan.${back.length > 0 ? ` Dikembalikan ke apoteker: ${back.map((l) => `${said(l)} (${CONDITION_LABEL[l.condition!].toLocaleLowerCase("id")})`).join(", ")}.` : ""}`;
}
