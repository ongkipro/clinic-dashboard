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
// The note that counts now: the newest correction, else the first one.
export const currentNote = (notes: TreatmentNote[]) => [...notes].reverse().find((n) => n.kind !== "addendum");
// A bill of this visit is paid in full and this treatment was not on it: the patient did not take it, so no cashier has anything to finish.
// The bill waits because the choice was never sent: nothing is billed yet and Pendampingan has not confirmed it. Then the cashier cannot help.
export const withChoice = (codes: string[], steps: Pick<Steps, "selection" | "payment">): string[] =>
  codes.map((c) => (c !== "payment_unpaid" ? c
    : steps.payment === "done" && steps.selection === "done" ? "not_chosen"
    : steps.payment === "not_started" && (steps.selection === "not_started" || steps.selection === "in_progress") ? "selection_missing" : c));
