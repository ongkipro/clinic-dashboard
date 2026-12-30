// Words of a treatment record (GAPS N04): notes, times in the branch's zone, amounts, and the blocker of a choice not sent. Pure.
import type { NoteKind, TreatmentNote, UsedMaterial } from "../../../modules/treatment/record";
import type { Steps } from "../../../modules/treatment/treatment";
import { formatQtyId } from "../../../modules/import/sheet";
import { ZONE } from "../jadwal/labels";

export const NOTE_KIND: Record<NoteKind, string> = { original: "Catatan tindakan", correction: "Koreksi", addendum: "Adendum" };
export const NOTE_ROLE = { doctor: "dokter", nurse: "perawat", therapist: "terapis" } as const;
export const CONTROL_OUTCOME = { booked: "Janji kontrol sudah dibuat front office.", dropped: "Pasien tidak ingin kontrol.", withdrawn: "Permintaan kontrol dibatalkan." } as const;
// The control visit on the paper the patient takes home: the appointment once it is made, else the day the room asked for.
export const controlForPatient = (c: { wanted_on: string; outcome: string | null; starts_at?: string | null } | null, tz: string): string =>
  !c || c.outcome === "dropped" || c.outcome === "withdrawn" ? "" : c.starts_at ? `Janji kontrol Anda: ${moment(c.starts_at, tz)}.` : `Kontrol yang disarankan: ${day(c.wanted_on)}. Resepsionis menghubungi Anda untuk jamnya.`;
export const day = (d: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`));
export const moment = (iso: string, tz: string) =>
  `${new Intl.DateTimeFormat("id-ID", { timeZone: tz, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso))} ${ZONE[tz] ?? ""}`.trim();
// Start and end of a treatment; the day once when both are on the same one.
export const period = (from: string, to: string, tz: string) => {
  const [a, b] = [moment(from, tz), moment(to, tz)];
  const day = a.lastIndexOf(", ") + 2; // "23 Des 2026, " before the clock
  return a.slice(0, day) === b.slice(0, day) ? `${a.replace(/ [A-Z]+$/, "")} sampai ${b.slice(day)}` : `${a} sampai ${b}`;
};
export const materialText = (m: UsedMaterial) => `${m.name}, ${formatQtyId(m.amount)} ${m.unit}${m.estimated ? " (perkiraan)" : ` · batch ${m.batch_no} · kedaluwarsa ${day(m.expiry)}`}`;
// What a line of the finish form was issued from: batch and expiry of each batch, "" when nothing is issued.
export const batchText = (batches: { batch_no: string; expiry: string; issued: number }[]) => batches.filter((b) => b.issued > 0).map((b) => `batch ${b.batch_no}, kedaluwarsa ${day(b.expiry)}`).join("; ");
// Open vial in the treatment room: remaining quantity and full branch date + clock for use_by (24 h toxins and multi-day jars cross midnight).
export const openVialLine = (o: { item_name: string | null; batch_no: string; remaining: number; unit: string; use_by: string; disposal_pending?: boolean; lapsed: boolean }, tz: string) =>
  `${o.item_name ?? "Vial"}${o.batch_no ? ` · batch ${o.batch_no}` : ""} · ${o.remaining}${o.unit ? ` ${o.unit}` : ""} tersisa · pakai sebelum ${moment(o.use_by, tz)}${o.disposal_pending ? " · dibuang, menunggu persetujuan" : o.lapsed ? " · lewat batas pakai" : ""}`;
// The note that counts now: the newest correction, else the first one.
export const currentNote = (notes: TreatmentNote[]) => [...notes].reverse().find((n) => n.kind !== "addendum");
// A bill of this visit is paid in full and this treatment was not on it: the patient did not take it, so no cashier has anything to finish,
// unless it is an approved mid-visit addition (which waits for its own bill or release while the initial bill is already paid).
// The bill waits because the choice was never sent: nothing is billed yet and Pendampingan has not confirmed it. Then the cashier cannot help.
export const withChoice = (codes: string[], steps: Pick<Steps, "selection" | "payment">, addition = false): string[] =>
  codes.map((c) => (c !== "payment_unpaid" ? c
    : !addition && steps.payment === "done" && steps.selection === "done" ? "not_chosen"
    : steps.payment === "not_started" && (steps.selection === "not_started" || steps.selection === "in_progress") ? "selection_missing" : c));
