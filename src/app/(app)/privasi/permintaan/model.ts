// UX-30 ▸ Permintaan pure list & label model (PR-50; T-121).
// A list row carries right, requester kind, MRN only (never patient name or clinical content),
// due time, urgency, state, assignee + active status, and SLA status.
import {
  allowedLinkKinds,
  closedLate,
  deadlineAt,
  minutesLeft,
  type LinkKind,
  type Outcome,
  OUTCOMES,
  type OutcomeBasisCode,
  REFUSAL_COPY,
  type Refusal,
  type Requester,
  type Right,
  RIGHT_LABEL,
  RIGHTS,
  type State,
  urgency,
  type Urgency,
} from "../../../../modules/privacy/requests/requests";
import { at, PURPOSE } from "../labels";
import type { DsrDetail, DsrLinkOptions, DsrListRow } from "../../../../modules/privacy/requests/db";

export const STATE: Record<State, { label: string; tone: "neutral" | "warning" | "success" | "locked" }> = {
  received: { label: "Diterima", tone: "neutral" },
  in_progress: { label: "Diproses", tone: "warning" },
  closed: { label: "Ditutup", tone: "locked" },
};

export const URGENCY: Record<Urgency, { label: string; tone: "danger" | "warning" | "neutral" | "locked" }> = {
  overdue: { label: "Lewat tenggat", tone: "danger" },
  due_soon: { label: "Kurang dari 24 jam", tone: "warning" },
  on_track: { label: "Sesuai jadwal", tone: "neutral" },
  closed: { label: "Selesai", tone: "locked" },
};

export const OUTCOME: Record<Outcome, string> = {
  fulfilled: "Dipenuhi",
  partially_fulfilled: "Sebagian dipenuhi",
  refused: "Ditolak",
  withdrawn: "Dibatalkan pemohon",
};

export const REQUESTER: Record<Requester, string> = {
  patient: "Pasien",
  guardian: "Wali",
  representative: "Kuasa",
};

export type Filter = { state: "open" | "closed" | "all"; right: Right | null };
export const parseFilter = (q: { status?: string; hak?: string }): Filter => ({
  state: q.status === "closed" || q.status === "all" ? q.status : "open",
  right: (RIGHTS as readonly string[]).includes(q.hak ?? "") ? (q.hak as Right) : null,
});

export type ViewRow = {
  id: string;
  right: string;
  who: string;
  due: Date;
  urgency: Urgency;
  left: number;
  state: State;
  verified: boolean;
  assignee: string | null;
  assigneeActive: boolean;
  outcome: string | null;
  late: boolean;
  closedAt: Date | null;
};

export function shapeList(rows: DsrListRow[], f: Filter, now: Date): ViewRow[] {
  return rows
    .filter((r) => (f.state === "all" || (f.state === "open") === (r.state !== "closed")) && (!f.right || r.right === f.right))
    .map((r) => ({
      id: r.id,
      right: RIGHT_LABEL[r.right],
      who: `${REQUESTER[r.requester]}${r.mrn ? ` · ${r.mrn}` : " · Pasien belum dipilih"}`,
      due: deadlineAt(r.receivedAt),
      urgency: urgency(r, now),
      left: minutesLeft(r.receivedAt, now),
      state: r.state,
      verified: !!r.identityVerifiedAt,
      assignee: r.assigneeName,
      assigneeActive: r.assigneeActive,
      outcome: r.outcome ? OUTCOME[r.outcome] : null,
      late: closedLate(r),
      closedAt: r.closedAt,
    }))
    .sort(
      (a, b) =>
        Number(a.state === "closed") - Number(b.state === "closed")
        || (a.state === "closed"
          ? (b.closedAt?.getTime() ?? 0) - (a.closedAt?.getTime() ?? 0)
          : a.due.getTime() - b.due.getTime()),
    );
}

export const counts = (rows: DsrListRow[], now: Date) => ({
  open: rows.filter((r) => r.state !== "closed").length,
  overdue: rows.filter((r) => urgency(r, now) === "overdue").length,
  unverified: rows.filter((r) => r.state !== "closed" && !r.identityVerifiedAt).length,
});

// The step the officer does next; its form stands open with the page's one solid button. Order of the database's own checks (dsr_verify,
// dsr_confirm_copy_handoff, dsr_link, dsr_close), which decide again. None while linked evidence belongs to another patient: dsr_close
// then refuses every result but the withdrawal, whatever else is linked.
export type Step = "pasien" | "identitas" | "salinan" | "bukti" | "tutup";
type StepOf = Pick<DsrDetail, "state" | "patientId" | "identityVerifiedAt" | "right" | "correctionScope" | "links" | "restrictionStatuses">;
export function nextStep(d: StepOf, o: Pick<DsrLinkOptions, "recordCopies" | "consentWithdrawals">): Step | null {
  if (d.state === "closed") return null;
  if (!d.identityVerifiedAt) return d.patientId ? "identitas" : "pasien";
  if (d.links.some((l) => !l.clusterValid)) return null;
  if (d.links.length > 0 || !d.patientId || allowedLinkKinds(d).length === 0) return "tutup";
  if (d.right === "access" && o.recordCopies.length === 0) return "salinan";
  // Nothing was ever agreed to, so there is nothing to withdraw or link (dsr_close counts such a purpose as already restricted).
  if (d.right === "restriction" && o.consentWithdrawals.length === 0 && d.restrictionStatuses.length > 0
    && d.restrictionStatuses.every((s) => s.status !== "still_active")) return "tutup";
  return "bukti";
}

// Words for the screen; the module keeps the codes and the rule.
export const LINK_KIND: Record<LinkKind, string> = {
  record_copy: "Salinan rekam medis yang sudah diserahkan",
  record_version: "Versi perbaikan rekam medis",
  record_correction: "Perbaikan rekam medis yang disetujui",
  record_addendum: "Adendum rekam medis bertanda tangan",
  consent_withdrawal: "Persetujuan yang sudah ditarik",
};
export const REFUSED: Record<Refusal, string> = {
  ...REFUSAL_COPY,
  basis_required: "Pilih alasan yang sesuai dengan hasilnya.",
  delivery_required: "Isi cara penyampaian, waktu, dan nomor tanda terima.",
  withdrawal_required: "Isi cara pemohon membatalkan dan keterangan petugas (minimal 5 huruf).",
  chronology_invalid: "Periksa waktunya: tidak boleh sebelum identitas diverifikasi atau salinan dibuat, dan tidak boleh di masa depan.",
  link_required: "Tautkan bukti dulu sebelum menutup dengan hasil ini.",
  cluster_changed: "Sebagian bukti bukan lagi milik pasien ini, karena data gabungan pasiennya sudah dipisah.",
  demographic_unavailable: "Perbaikan identitas dan kontak pasien belum bisa ditutup sebagai dipenuhi.",
  restriction_still_active: "Masih ada persetujuan yang aktif untuk tujuan ini. Tarik persetujuannya dulu.",
};

// The results that can be picked: before the identity is verified only the requester's own withdrawal; erasure (D3) and an identity
// correction (D2) are never fulfilled in full. dsr_close refuses the others.
export function outcomesFor(d: Pick<DsrDetail, "identityVerifiedAt" | "right" | "correctionScope">): readonly Outcome[] {
  if (!d.identityVerifiedAt) return ["withdrawn"];
  const never = d.right === "erasure" || (d.right === "correction" && d.correctionScope === "demographic");
  return OUTCOMES.filter((o) => o !== "fulfilled" || !never);
}

// The reasons each result accepts (dsr_close checks the same families).
export const BASES: Record<Outcome, readonly OutcomeBasisCode[]> = {
  fulfilled: ["fulfilled_delivered", "fulfilled_corrected", "fulfilled_consent_withdrawn", "fulfilled_restricted"],
  partially_fulfilled: ["partial_medical_record_retention_pmk24_2022", "partial_demographic_edit_pending", "partial_subset_applied"],
  refused: [
    "refused_medical_record_retention_pmk24_2022",
    "refused_statutory_tax_accounting_retention",
    "refused_demographic_edit_unavailable",
    "refused_unverifiable_or_unauthorized",
    "refused_no_matching_data",
  ],
  withdrawn: ["withdrawn_by_requester"],
};

// What can be linked now: the records the database offers for this patient (dsr_link_options), without those already linked. A copy keeps
// the receipt number of its hand-over, which dsr_link compares.
export type Evidence = { kind: LinkKind; id: string; label: string; handoffRef?: string };
export function evidenceOf(o: DsrLinkOptions, links: readonly { kind: LinkKind; linkId: string }[]): Evidence[] {
  const all: Evidence[] = [
    ...o.recordCopies.map((x) => ({ kind: "record_copy" as const, id: x.id, handoffRef: x.handoffRef,
      label: `Salinan RME ${at(x.requestedAt)} (${x.recordCount} rekam medis), tanda terima ${x.handoffRef}` })),
    ...o.recordVersions.map((x) => ({ kind: "record_version" as const, id: x.id, label: `Perbaikan ${at(x.createdAt)}` })),
    ...o.recordCorrections.map((x) => ({ kind: "record_correction" as const, id: x.id, label: x.decidedAt ? `Disetujui ${at(x.decidedAt)}` : "Perbaikan yang disetujui" })),
    ...o.recordAddenda.map((x) => ({ kind: "record_addendum" as const, id: x.id, label: `Adendum ${x.seq}, ${at(x.createdAt)}` })),
    ...o.consentWithdrawals.map((x) => ({ kind: "consent_withdrawal" as const, id: x.id, label: `${PURPOSE[x.purpose] ?? "Persetujuan"}, ditarik ${at(x.withdrawnAt)}` })),
  ];
  return all.filter((e) => !links.some((l) => l.kind === e.kind && l.linkId === e.id));
}
