// Hari Ini: the step a visit's row names, in the words of the track, with what the visit waits for (DECIDED-q-ux UX-1, UX-8). Pure.
import { currentStep, type VisitStep } from "../../../components/visit-track/visit-track";
import { BLOCKER_COPY, type CloseBlocker, closeBlocker, type LeftReason, STEP_COLUMNS, type trackStates, TREATMENT_FIRST, type Visit } from "../../../modules/visits/visits";

// The step an open visit is at, in the track's own words, when nothing blocks it: the step in progress, or the step after
// the last finished one. lazy: only up to Bayar — after payment a not-started step may simply not apply (no medicine to hand over) and the
// row cannot tell; marking skipped steps not_needed is the database's job (visit step writers, R3).
const STEP_WORD: Record<(typeof STEP_COLUMNS)[number], VisitStep> = {
  intake: "Pendampingan", doctor: "Dokter", selection: "Pilihan", consent: "Persetujuan", payment: "Bayar",
  preparation: "Persiapan", treatment: "Tindakan", dispensing: "Serahkan",
};
// Whom or what a step waits for, so the desk knows who moves next.
const WAITS_FOR: Partial<Record<(typeof STEP_COLUMNS)[number], string>> = {
  intake: "Menunggu pendampingan", doctor: "Menunggu dokter", selection: "Menunggu pilihan pasien", consent: "Menunggu persetujuan pasien", payment: "Menunggu tagihan",
};
export const LEFT_WHY: Record<LeftReason, string> = { long_wait: "menunggu terlalu lama", changed_mind: "berubah pikiran", other: "alasan lain" };
export type At = { at: VisitStep; note: string | null; tone?: "warning" | "danger" };
function nextStep(v: Visit): At | null {
  const now = STEP_COLUMNS.find((c) => v[c] === "in_progress");
  if (now) return { at: STEP_WORD[now], note: now === "doctor" ? "Sedang diperiksa dokter" : now === "intake" ? "Sedang didampingi" : "Sedang berjalan" };
  const last = STEP_COLUMNS.reduce((i, c, j) => (v[c] === "done" ? j : i), -1);
  const after = STEP_COLUMNS.slice(last + 1, STEP_COLUMNS.indexOf("payment") + 1).find((c) => v[c] === "not_started");
  return after ? { at: STEP_WORD[after], note: WAITS_FOR[after] ?? "Menunggu" } : null;
}
// The step the row names, with what it waits for. `held`: a treatment that was paid or belongs to a package is still to come. `closes`: the
// visit's main step is Tutup Kunjungan. `decided`: the examination left nothing to choose (known to the front desk's board only), so no step is waited for.
const HELD_AT: Record<CloseBlocker, VisitStep> = { unbilled_addition: "Bayar", unpaid_bill: "Bayar", pending_dispensing: "Serahkan", pending_treatment: "Tindakan" };
export function standing(v: Visit, t: ReturnType<typeof trackStates>, held: boolean, closes: boolean, decided = false): At {
  if (v.closedAt) return v.left ? { at: "Daftar", note: `Pulang sebelum dilayani, ${LEFT_WHY[v.left]}` } : { at: "Selesai", note: null };
  if (t.blocker === TREATMENT_FIRST) return { at: "Tindakan", note: t.blocker, tone: "warning" };
  if (t.blocker) {
    const cb = closeBlocker(v);
    const at = !t.waits || !cb ? currentStep(t.states)?.step ?? "Selesai" : t.blocker === BLOCKER_COPY[cb] ? HELD_AT[cb] : "Bayar"; // other words: boardBlocker, no bill yet
    return { at, note: t.blocker, tone: t.waits ? "warning" : "danger" };
  }
  if (held && v.doctor === "done" && v.treatment === "not_started") return { at: "Tindakan", note: "Menunggu tindakan" };
  if (closes && decided) return { at: "Selesai", note: "Tinggal ditutup" };
  return nextStep(v) ?? (closes ? { at: "Selesai", note: "Tinggal ditutup" } : { at: currentStep(t.states)?.step ?? "Selesai", note: null });
}

// The day card: the ring counts today, `open` of today only (the older ones have their own link). `gone`, part of `closed`: went home before anything was
// done, so no finished visit.
export function dayCount(n: { closed: number; gone?: number; open: number; arrivals: number; missed: number }): { done: number; all: number; line: string } {
  const gone = n.gone ?? 0;
  return {
    done: n.closed - gone, all: n.closed - gone + n.open + n.arrivals,
    line: `${n.open} sedang berjalan · ${n.arrivals} belum datang${n.missed > 0 ? `, ${n.missed} lewat jamnya` : ""}${gone > 0 ? ` · ${gone} pulang sebelum dilayani` : ""}`,
  };
}
