// Permintaan Klinis labels (UX-27, 19:93, PR-45; T-056): shared by the pages, the actions and the forms.
import { ROLE_LABEL } from "../../../components/shell/nav";

export const KIND_LABEL: Record<string, string> = { addition: "Tindakan Tambahan", plan_change: "Ubah Rencana", substitution: "Tukar Layanan" };
export const STATE: Record<string, { tone: "neutral" | "warning" | "success" | "danger"; label: string }> = {
  pending: { tone: "warning", label: "Menunggu" },
  approved: { tone: "success", label: "Disetujui" },
  declined: { tone: "danger", label: "Ditolak" },
  cancelled: { tone: "neutral", label: "Dibatalkan" },
};
// The visit closed before a doctor decided (0583): nobody cancelled it.
export const ENDED = "Kunjungan ditutup";
export const stateOf = (r: { state: string; ended_with_visit?: boolean }) => (r.ended_with_visit ? { ...STATE.cancelled, label: ENDED } : STATE[r.state]);
// One role vocabulary for the app (nav.ts is canonical, D-36).
export const roleLabel = (role: string) => (ROLE_LABEL as Record<string, string>)[role] ?? role;
// "1 Des 2026, 13.15 WIB": no-break spaces inside the date and inside the time, so a line breaks only between the two (large text on a phone).
const fmtAt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const when = (iso: string) => `${fmtAt.format(new Date(iso))} WIB`.replace(/ /g, "\u00a0").replace(",\u00a0", ", ");
export const UNIT_LABEL: Record<string, string> = { unit: "unit", ml: "ml", mg: "mg", cm2: "cm²", helai: "helai" };
export const PROPOSERS = new Set(["bc", "doctor", "nurse", "therapist"]);
export const READERS = new Set(["bc", "doctor", "nurse", "therapist", "facility_head", "records_officer"]);
// Integer rupiah, signed (display only).
export function rupiah(n: number): string {
  const s = new Intl.NumberFormat("id-ID").format(Math.abs(n));
  return `${n < 0 ? "−" : n > 0 ? "+" : ""}Rp${s}`;
}
export function formatDose(micro: number): string {
  const int = Math.floor(micro / 1_000_000);
  const frac = String(micro % 1_000_000).padStart(6, "0").replace(/0+$/, "");
  return frac ? `${int},${frac}` : String(int);
}

export const doseText = (micro?: number | null, unit?: string | null) => (micro && unit ? ` · ${formatDose(micro)} ${UNIT_LABEL[unit] ?? unit}` : "");

// Who may open /persetujuan-tindakan (persetujuan-tindakan/data.ts READERS, DEC-065): the "Buka Persetujuan Tindakan" link is for them only.
export const CONSENT_READERS = new Set(["doctor", "nurse"]);

// The note beside the decision forms of a pending request on an open visit (HYG-AUDIT-42): the requester who holds a deciding role cannot
// decide their own request; anyone else the database does not let decide (r.can_decide false) reads who decides; a decider reads nothing.
export function decisionNote(r: { can_decide: boolean; can_cancel: boolean }, deciderRole: boolean): "self" | "others" | null {
  if (r.can_cancel && deciderRole) return "self";
  return r.can_decide ? null : "others";
}
