// UX-30 ▸ Permintaan pure list & label model (PR-50; T-121).
// A list row carries right, requester kind, MRN only (never patient name, contact or clinical content),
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
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { ContactRow } from "../../../../modules/privacy/contacts/contacts";
import { CONTACTS, count, fmt, KIND as CONTACT_KIND, SOURCE as CONTACT_SOURCE, STATE as CONTACT_STATE, TOLD } from "../calon-pasien/labels";
import { at, PURPOSE } from "../labels";
import type { DsrDetail, DsrLinkOptions, DsrListRow } from "../../../../modules/privacy/requests/db";

export const STATE: Record<State, { label: string; tone: "neutral" | "warning" | "success" | "locked" }> = {
  received: { label: "Diterima", tone: "neutral" },
  in_progress: { label: "Diproses", tone: "warning" },
  closed: { label: "Ditutup", tone: "locked" },
};

/** A request nobody holds waits for an officer; "Diproses" beside "Belum ditugaskan" contradicts itself. */
export const stateOf = (state: State, assigned: boolean) => (state === "in_progress" && !assigned ? { ...STATE.in_progress, label: "Menunggu petugas" } : STATE[state]);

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

// `from`: whose requests. Patients (dsr_requests) and people who never became one (contact_clearings) keep their own stores and rules (DEC-126,
// ACCESS-12); the officer sees one list, so nothing waits on a second page.
export type From = "all" | "patient" | "contact";
export type Filter = { state: "open" | "closed" | "all"; right: Right | null; from: From };
export const FROM_KEY: Record<Exclude<From, "all">, string> = { patient: "pasien", contact: "calon" };
export const parseFilter = (q: { status?: string; hak?: string; dari?: string }): Filter => ({
  from: q.dari === FROM_KEY.patient ? "patient" : q.dari === FROM_KEY.contact ? "contact" : "all",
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
  href: string;
  contact?: { badge: { label: string; tone: StatusTone }; by: string; result: string }; // a person who is no patient: other states and nobody assigned
};

const minutes = (due: Date, now: Date) => Math.floor((due.getTime() - now.getTime()) / 60_000);
// A request of a person who is not a patient, in the same row. Put off with a reason ("Ditunda") it still waits, without the red deadline.
function contactRow(r: ContactRow, now: Date): ViewRow {
  const due = new Date(r.due_at), waits = r.state === "open" || r.state === "held", left = minutes(due, now), closedAt = r.decided_at ? new Date(r.decided_at) : null;
  return {
    id: r.id, right: CONTACT_KIND[r.kind], who: `Calon pasien · ${CONTACT_SOURCE[r.source]}${r.branch_name ? `, ${r.branch_name}` : ""}`, due, left,
    urgency: !waits ? "closed" : r.state === "held" ? "on_track" : left < 0 ? "overdue" : left <= 24 * 60 ? "due_soon" : "on_track",
    state: waits ? "received" : "closed", verified: true, assignee: null, assigneeActive: true, outcome: waits ? null : CONTACT_STATE[r.state].label,
    late: !waits && r.kind !== "expired" && !!closedAt && closedAt > due, closedAt: waits ? null : closedAt, href: `${CONTACTS.href}/${r.id}`,
    contact: { badge: CONTACT_STATE[r.state], by: r.created_by,
      result: [closedAt && fmt(r.decided_at!), r.decided_by, r.state === "cleared" && count(r.lead_count, r.conversation_count, r.message_count), r.told_channel && `dikabari lewat ${TOLD[r.told_channel]}`].filter(Boolean).join(" · ") },
  };
}
const CONTACT_RIGHT: Partial<Record<ContactRow["kind"], Right>> = { erase: "erasure" }; // a question names no right

export function shapeList(rows: DsrListRow[], contacts: ContactRow[], f: Filter, now: Date): ViewRow[] {
  const people = f.from === "patient" ? [] : contacts.filter((r) => !f.right || CONTACT_RIGHT[r.kind] === f.right).map((r) => contactRow(r, now)).filter((r) => f.state === "all" || (f.state === "open") === (r.state !== "closed"));
  return [...people, ...(f.from === "contact" ? [] : rows)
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
      href: `/privasi/permintaan/${r.id}`,
    }))]
    .sort(
      (a, b) =>
        Number(a.state === "closed") - Number(b.state === "closed")
        || (a.state === "closed"
          ? (b.closedAt?.getTime() ?? 0) - (a.closedAt?.getTime() ?? 0)
          : a.due.getTime() - b.due.getTime()),
    );
}

export const counts = (rows: ViewRow[]) => ({
  overdue: rows.filter((r) => r.urgency === "overdue").length,
  unverified: rows.filter((r) => r.state !== "closed" && !r.verified).length,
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
  patient_revision: "Perubahan data pasien",
};
export const REFUSED: Record<Refusal, string> = {
  ...REFUSAL_COPY,
  basis_required: "Pilih alasan yang sesuai dengan hasilnya.",
  delivery_required: "Isi cara penyampaian, waktu, dan nomor tanda terima.",
  withdrawal_required: "Isi cara pemohon membatalkan dan keterangan petugas (minimal 5 huruf).",
  chronology_invalid: "Periksa waktunya: tidak boleh sebelum identitas diverifikasi atau salinan dibuat, dan tidak boleh di masa depan.",
  link_required: "Tautkan bukti dulu sebelum menutup dengan hasil ini.",
  cluster_changed: "Sebagian bukti bukan lagi milik pasien ini, karena data gabungan pasiennya sudah dipisah.",
  restriction_still_active: "Masih ada persetujuan yang aktif untuk tujuan ini. Tarik persetujuannya dulu.",
};

// The results that can be picked: before the identity is verified only the requester's own withdrawal; an erasure (D3) is never fulfilled in
// full. dsr_close refuses the others.
export function outcomesFor(d: Pick<DsrDetail, "identityVerifiedAt" | "right" | "correctionScope">): readonly Outcome[] {
  if (!d.identityVerifiedAt) return ["withdrawn"];
  return OUTCOMES.filter((o) => o !== "fulfilled" || d.right !== "erasure");
}

// The reasons of each result that fit what was asked (dsr_close checks the family of the result). partial_demographic_edit_pending and
// refused_demographic_edit_unavailable are from before a patient's data could be changed in the app: read on old requests, never offered.
const DONE: Record<Right, OutcomeBasisCode> = {
  access: "fulfilled_delivered", correction: "fulfilled_corrected", consent_withdrawal: "fulfilled_consent_withdrawn", restriction: "fulfilled_restricted", erasure: "partial_medical_record_retention_pmk24_2022",
};
export function basesFor(right: Right, outcome: Outcome): readonly OutcomeBasisCode[] {
  if (outcome === "withdrawn") return ["withdrawn_by_requester"];
  if (outcome === "fulfilled") return [DONE[right]];
  if (outcome === "partially_fulfilled") return right === "erasure" ? ["partial_medical_record_retention_pmk24_2022", "partial_subset_applied"] : ["partial_subset_applied"];
  return ["refused_medical_record_retention_pmk24_2022", "refused_statutory_tax_accounting_retention", "refused_unverifiable_or_unauthorized", "refused_no_matching_data"];
}

// The fields of a patient's data by name (patient_update, patient_identity_correct); a value never stands on this page.
const FIELD: Record<string, string> = {
  full_name: "nama", birth_date: "tanggal lahir", sex: "jenis kelamin", religion: "agama", occupation: "pekerjaan", education: "pendidikan", marital_status: "status kawin",
  address: "alamat", phone: "nomor HP", guardian: "wali",
};
export const changedWords = (changed: readonly string[]) => {
  const words = [...new Set(changed.map((k) => FIELD[k] ?? "nomor identitas"))];
  const s = new Intl.ListFormat("id-ID").format(words);
  return s.charAt(0).toUpperCase() + s.slice(1);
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
    ...o.patientRevisions.map((x) => ({ kind: "patient_revision" as const, id: x.id, label: `${changedWords(x.changed)}, diubah ${at(x.createdAt)}` })),
    ...o.consentWithdrawals.map((x) => ({ kind: "consent_withdrawal" as const, id: x.id, label: `${PURPOSE[x.purpose] ?? "Persetujuan"}, ditarik ${at(x.withdrawnAt)}` })),
  ];
  return all.filter((e) => !links.some((l) => l.kind === e.kind && l.linkId === e.id));
}
