// Rutinitas di Rumah (CF-7, 0512) in words: pure, for the page, the print, the text for a chat, the form and the tests.
import { longDay, plusDays } from "../plans/words";

export const EVERY: Record<string, string> = { daily: "Setiap hari", alternate: "Selang sehari", twice_week: "2 kali seminggu", weekly: "1 kali seminggu", needed: "Bila perlu" };
export const STILL: Record<string, string> = { yes: "Ya", sometimes: "Kadang", no: "Tidak lagi" };
const STORAGE: Record<string, string> = { ruang: "Simpan di suhu ruang", sejuk: "Simpan di tempat sejuk", dingin: "Simpan di kulkas" };
const WHY: Record<string, string> = { recalled: "ditarik dari peredaran", stopped: "tidak dipakai lagi oleh klinik", expired: "sudah lewat masa pakainya" };

export type Stopped = "recalled" | "stopped" | "expired";
/** What the clinic knows of the product: from its last hand-over and its registration. */
export type ProductFacts = { external?: boolean; on?: string; until?: string; storage?: string; stopped?: Stopped };
export type RoutineLine = ProductFacts & {
  id: string; stock_item_id?: string; name: string; medicine: boolean; morning: boolean; evening: boolean; use: string; every: string; from_on?: string; stop_days?: number;
};
export type RoutineSource = ProductFacts & { stock_item_id: string; name: string; medicine: boolean; use?: string };
export type PatientRoutine = {
  today: string; role: string; patient: { name: string; mrn: string }; clinic: string; legal?: string | null; branch: string; address: string | null; timezone: string; reader: string;
  version: number; lines: RoutineLine[]; sources: RoutineSource[]; next: { starts_at: string; on: string } | null;
  versions: { version: number; at: string; by: string; as: string; note: string | null; lines: RoutineLine[] }[];
  checked: { at: string; by: string; visit_id: string; version: number; answers: Record<string, string> } | null;
};

export const PARTS = [{ key: "morning", label: "Pagi" }, { key: "evening", label: "Malam" }] as const;
/** The lines the patient may still use, of one part of the day, in the order of the sheet. */
export const linesOf = (lines: RoutineLine[], part: "morning" | "evening") => lines.filter((l) => l[part] && !l.stopped);
export const outLines = (lines: RoutineLine[]) => lines.filter((l) => l.stopped);
export const outText = (l: RoutineLine) => `${l.name} dikeluarkan dari lembar pasien karena ${WHY[l.stopped ?? "stopped"]}. Tulis penggantinya atau hapus barisnya.`;

/** How often, from which day, and when to stop: what stands under the name. */
export function lineNotes(l: Omit<RoutineLine, "id" | "medicine">, today: string, nextOn?: string | null): string[] {
  return [
    `${EVERY[l.every] ?? l.every}${l.from_on && l.from_on > today ? `, mulai ${longDay(l.from_on)}` : ""}`,
    ...(l.stop_days ? [`Hentikan ${l.stop_days} hari sebelum tindakan${nextOn ? `. Bila janji ${longDay(nextOn)} untuk tindakan, berhenti mulai ${longDay(plusDays(nextOn, -l.stop_days))}` : ""}`] : []),
    ...[l.external ? "Obat luar" : "", l.until ? `Pakai sebelum ${longDay(l.until)}` : "", l.storage ? (STORAGE[l.storage] ?? "") : ""].filter(Boolean),
  ];
}
export function routineText(d: { clinic: string; branch: string; patient: string }, r: Pick<PatientRoutine, "lines" | "today" | "next">): string {
  return [
    `Rutinitas di Rumah, ${d.patient}`, `${d.clinic}, ${d.branch}`,
    ...PARTS.flatMap(({ key, label }) => {
      const rows = linesOf(r.lines, key);
      return rows.length ? ["", label, ...rows.map((l, i) => `${i + 1}. ${l.name}: ${l.use} (${lineNotes(l, r.today, r.next?.on).join("; ")})`)] : [];
    }),
    "", "Hentikan dan hubungi klinik bila kulit terasa perih, bengkak atau timbul ruam.",
  ].join("\n");
}
/** What changed from the version before, for the list of versions. */
export function changes(now: RoutineLine[], before: RoutineLine[] | undefined): string {
  if (!before) return `${now.length} produk ditulis`;
  const same = (a: RoutineLine, b: RoutineLine) => (["name", "use", "every", "morning", "evening", "from_on", "stop_days"] as const).every((k) => a[k] === b[k]);
  const added = now.filter((l) => !before.some((b) => b.id === l.id)).map((l) => l.name);
  const gone = before.filter((b) => !now.some((l) => l.id === b.id)).map((l) => l.name);
  const changed = now.filter((l) => before.some((b) => b.id === l.id && !same(l, b))).map((l) => l.name);
  return [added.length ? `ditambah ${added.join(", ")}` : "", changed.length ? `diubah ${changed.join(", ")}` : "", gone.length ? `dihapus ${gone.join(", ")}` : ""].filter(Boolean).join("; ") || "urutannya diubah";
}
