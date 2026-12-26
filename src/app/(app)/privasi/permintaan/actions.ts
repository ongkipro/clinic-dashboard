"use server";
// UX-30 ▸ Permintaan server actions (PR-50; T-121). Every action checks rendered context first
// (HYG-009 B2-1) and delegates authority, idempotency, chronology, cluster revalidation, and D3/D4
// enforcement to the database definers of migration 0134.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { known } from "../../kasir/retry";
import { CommandError } from "../../../../lib/command";
import { str, UUID, wibTime } from "../../../../lib/form";
import { clinicClosed, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import {
  assignDsr,
  bindDsrSubject,
  CHANNELS,
  closeDsr,
  confirmCopyHandoff,
  CORRECTION_SCOPES,
  IDENTITY_METHODS,
  LINK_KINDS,
  linkDsrEvidence,
  logDsr,
  OUTCOME_BASES,
  OUTCOMES,
  REQUESTERS,
  RESTRICTION_PURPOSES,
  RIGHTS,
  verifyDsrIdentity,
  type Channel,
  type CorrectionScope,
  type IdentityMethod,
  type LinkKind,
  type Outcome,
  type OutcomeBasisCode,
  type Requester,
  type RestrictionPurpose,
  type Right,
} from "../../../../modules/privacy/requests";
import { moveCopyTask, setCopyReady, sendCopyTask } from "../../../../modules/privacy/copy-tasks";
import { REFUSED } from "./model";

export type DsrActionState = { error?: string; ok?: string; createdId?: string; values?: Record<string, string>; n?: number };

const COPY: Record<string, string> = {
  ...REFUSED,
  ERR_FORBIDDEN: "Hanya Owner atau Admin Pusat dengan tugas pelindungan data yang dapat memproses permintaan ini.",
  ERR_NOT_FOUND: "Permintaan atau data terkait tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Status permintaan sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum lengkap atau belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: clinicClosed("Belum bisa diproses"),
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_IMMUTABLE: "Data permintaan yang sudah tercatat tidak dapat diubah.",
  patient_not_found: "Pasien tidak ditemukan pada klinik ini.",
  subject_locked_after_verify: "Pasien tidak dapat dipilih lagi setelah identitas diverifikasi.",
  subject_already_bound: "Permintaan ini sudah punya pasien.",
  assignee_not_privacy_officer: "Orang itu bukan petugas pelindungan data yang aktif di klinik ini. Pilih petugas lain.",
  handoff_ref_required: "Isi nomor tanda terima salinan (3–200 huruf).",
  copy_handoff_unconfirmed: "Serah terima salinan ini belum dikonfirmasi, atau nomor tanda terimanya tidak cocok.",
  file_required: "Pilih berkas PDF yang diserahkan. Salinan ini dibuat sebelum aplikasi mengenali berkasnya.",
  file_not_this_copy: "Berkas PDF ini bukan salinan yang sudah diperiksa. Pilih berkas yang benar-benar diserahkan.",
  handoff_already_confirmed: "Serah terima salinan ini sudah dicatat dengan isi lain. Muat ulang halaman untuk melihatnya.",
  addresses_request_required: "Konfirmasi dulu bahwa perbaikan ini menjawab permintaan pasien.",
  link_invalid_for_request: "Bukti ini tidak sesuai dengan permintaannya, atau bukan milik pasien ini.",
  correction_scope_required: "Pilih data yang diperbaiki.",
  requested_purposes_required: "Pilih minimal satu penggunaan data yang dibatasi.",
  copy_not_approved: "Salinan ini belum diperiksa dokter. Teruskan ke cabang dulu; serah terima dibuka setelah diperiksa.",
  already_approved: "Salinannya sudah diperiksa, jadi tidak bisa dipindahkan. Muat ulang halaman.",
  copy_task_exists: "Permintaan salinan ini sudah diteruskan ke cabang. Muat ulang halaman.",
  ready_on: "Pilih tanggal dari hari ini sampai 60 hari ke depan.",
  subject_required: "Permintaan ini belum punya pasien, jadi buktinya tidak bisa ditautkan.",
};

const done = (prev: DsrActionState, s: DsrActionState): DsrActionState => ({ ...s, n: (prev.n ?? 0) + 1 });
// A refusal before the database keeps n, so the form keeps its key: it may be the one of an unknown outcome (HYG-AUDIT-96). Only a malformed key rotates.
const stay = (prev: DsrActionState, s: DsrActionState): DsrActionState => ({ ...s, n: prev.n ?? 0 });
// The answer's copy of the form (no context, no key), so the form can be filled again; a repeated field (requested_purposes) is joined
// with "," (its values are codes).
const keep = (f: FormData) => {
  const out: Record<string, string> = {};
  for (const [k, v] of f.entries()) {
    if (typeof v !== "string" || k.startsWith("ctx_") || k.startsWith("$") || k === "key") continue;
    out[k] = k in out ? `${out[k]},${v}` : v;
  }
  return out;
};

// Explicit WIB wall-time parser (Finding #7: never silently default to "now").
const parseWib = (v: string): Date | null => {
  const at = /^.{16}(:[0-5]\d)?$/.test(v) ? wibTime(v.slice(0, 16)) : null;
  return at && new Date(at.getTime() + Number(v.slice(17)) * 1000);
};

const errMsg = (e: unknown): string => {
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    return COPY[r] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  }
  return unsure("privasi-permintaan", e, "Perubahan belum pasti tersimpan. Muat ulang halaman untuk memeriksa status terbaru.");
};

async function runWrite<T>(
  prev: DsrActionState,
  f: FormData,
  work: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0]) => Promise<T>,
  onOk: (res: T) => DsrActionState,
  revalidateId?: string,
): Promise<DsrActionState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(prev, { error: COPY.ERR_FORBIDDEN, values: keep(f) });
  if (staleContext(f, rc.active.context)) return stay(prev, { error: STALE_CONTEXT, values: keep(f) });
  try {
    const res = await withTenantContext(await appPool(), rc.active.context, work);
    revalidatePath("/privasi/permintaan");
    if (revalidateId) revalidatePath(`/privasi/permintaan/${revalidateId}`);
    return done(prev, onOk(res));
  } catch (e) {
    // An unknown outcome (not a domain refusal) may have committed: keep n so a keyed form keeps its key and the retry replays
    // (HYG-AUDIT-22, the kasir rule). Every known answer moves n, so the next request gets a fresh key.
    if (!known(e)) return { ...prev, error: errMsg(e), ok: undefined, createdId: undefined, values: keep(f), n: prev.n ?? 0 };
    return done(prev, { error: errMsg(e), values: keep(f) });
  }
}

export async function logDsrAction(prev: DsrActionState, f: FormData): Promise<DsrActionState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return done(prev, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  const requester = str(f, "requester_kind") as Requester;
  const right = str(f, "right") as Right;
  const channel = str(f, "channel") as Channel;
  const receivedAt = parseWib(str(f, "received_at"));
  const confirmedReceipt = f.get("confirm_received_at") === "on";
  const patientRaw = str(f, "patient_id");
  const patientId = patientRaw ? patientRaw : null;

  if (!REQUESTERS.includes(requester) || !RIGHTS.includes(right) || !CHANNELS.includes(channel)) {
    return stay(prev, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  }
  if (!receivedAt || !confirmedReceipt || new Date(receivedAt).getTime() > Date.now()) {
    return stay(prev, { error: "Isi dan konfirmasi waktu pertama permintaan diterima (WIB, tidak di masa depan).", values: keep(f) });
  }
  if (patientId && !UUID.test(patientId)) {
    return stay(prev, { error: COPY.patient_not_found, values: keep(f) });
  }

  let correctionScope: CorrectionScope | null = null;
  if (right === "correction") {
    const sc = str(f, "correction_scope") as CorrectionScope;
    if (!CORRECTION_SCOPES.includes(sc)) return stay(prev, { error: COPY.correction_scope_required, values: keep(f) });
    correctionScope = sc;
  }

  let requestedPurposes: RestrictionPurpose[] | null = null;
  if (right === "restriction") {
    const picked = f.getAll("requested_purposes").filter((v): v is RestrictionPurpose => typeof v === "string" && (RESTRICTION_PURPOSES as readonly string[]).includes(v));
    if (picked.length === 0) return stay(prev, { error: COPY.requested_purposes_required, values: keep(f) });
    requestedPurposes = [...new Set(picked)];
  }

  return runWrite(
    prev,
    f,
    (db) => logDsr(db, key, { patientId, requester, right, channel, receivedAt, correctionScope, requestedPurposes }),
    (r) => ({ ok: r.replayed ? "Permintaan ini sudah tercatat sebelumnya; tidak ada permintaan baru." : "Permintaan dicatat. Tenggat 3×24 jam berjalan dari waktu diterima.", createdId: r.id }),
  );
}

export async function bindSubjectAction(prev: DsrActionState, f: FormData): Promise<DsrActionState> {
  const id = str(f, "id");
  const patientId = str(f, "patient_id");
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (!patientId) return done(prev, { error: "Cari lalu pilih pasien dulu." });
  if (!UUID.test(patientId)) return done(prev, { error: COPY.patient_not_found, values: keep(f) });
  return runWrite(prev, f, (db) => bindDsrSubject(db, id, patientId), () => ({ ok: "Pasien disimpan." }), id);
}

export async function verifyIdentityAction(prev: DsrActionState, f: FormData): Promise<DsrActionState> {
  const id = str(f, "id");
  const method = str(f, "method") as IdentityMethod;
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (!IDENTITY_METHODS.includes(method)) return done(prev, { error: COPY.identity_method, values: keep(f) });
  return runWrite(prev, f, (db) => verifyDsrIdentity(db, id, method), () => ({ ok: "Identitas pemohon terverifikasi. Permintaan kini dapat diproses." }), id);
}

export async function assignDsrAction(prev: DsrActionState, f: FormData): Promise<DsrActionState> {
  const id = str(f, "id");
  const staffRaw = str(f, "staff_id");
  const staffId = staffRaw ? staffRaw : null;
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (staffId && !UUID.test(staffId)) return done(prev, { error: COPY.assignee_not_privacy_officer, values: keep(f) });
  return runWrite(prev, f, (db) => assignDsr(db, id, staffId), () => ({ ok: staffId ? "Petugas penanggung jawab diperbarui." : "Penugasan dikosongkan." }), id);
}

export async function confirmCopyHandoffAction(prev: DsrActionState, f: FormData): Promise<DsrActionState> {
  const id = str(f, "id");
  const copyRequestId = str(f, "copy_request_id");
  const artifactSha256 = str(f, "artifact_sha256").toLowerCase();
  const channel = str(f, "handoff_channel") as Channel;
  const handedOffAt = parseWib(str(f, "handed_off_at"));
  const handoffRef = str(f, "handoff_ref");
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (
    !UUID.test(copyRequestId) ||
    !/^([0-9a-f]{64})?$/.test(artifactSha256) ||
    !CHANNELS.includes(channel) ||
    !handedOffAt ||
    handoffRef.length < 3 ||
    handoffRef.length > 200
  ) {
    return done(prev, {
      error: "Lengkapi salinan, cara dan waktu penyerahan (WIB), dan nomor tanda terima (3–200 huruf).",
      values: keep(f),
    });
  }
  return runWrite(
    prev,
    f,
    (db) => confirmCopyHandoff(db, id, { copyRequestId, artifactSha256: artifactSha256 || null, channel, handedOffAt, handoffRef }),
    () => ({ ok: "Serah terima salinan tercatat. Sekarang tautkan salinannya sebagai bukti." }),
    id,
  );
}

// CLINICAL-39: the branch makes the copy, a doctor there checks it. Keyed: a second press answers the same task. A task nobody checked yet may
// move to another branch the patient visited.
export async function sendCopyTaskAction(prev: DsrActionState, f: FormData): Promise<DsrActionState> {
  return copyTask(prev, f, sendCopyTask, "Diteruskan ke cabang. Anda dikabari setelah dokter memeriksa salinannya.");
}
export async function moveCopyTaskAction(prev: DsrActionState, f: FormData): Promise<DsrActionState> {
  return copyTask(prev, f, moveCopyTask, "Dipindahkan ke cabang lain. Anda dikabari setelah dokter di sana memeriksa salinannya.");
}
export async function copyReadyAction(prev: DsrActionState, f: FormData): Promise<DsrActionState> {
  const [id, branch, key, on] = [str(f, "id"), str(f, "branch"), str(f, "key"), str(f, "ready_on")];
  if (!UUID.test(key)) return done(prev, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(branch)) return stay(prev, { error: "Pilih cabang tempat mengambil salinan.", values: keep(f) });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) return stay(prev, { error: COPY.ready_on, values: keep(f) });
  return runWrite(prev, f, (db) => setCopyReady(db, key, id, branch, on), () => ({ ok: "Tanggal salinan siap tersimpan. Pesan untuk pemohon sudah memakai tanggal ini." }), id);
}
async function copyTask(prev: DsrActionState, f: FormData, command: typeof sendCopyTask, ok: string): Promise<DsrActionState> {
  const id = str(f, "id");
  const branch = str(f, "branch");
  const key = str(f, "key");
  if (!UUID.test(key)) return done(prev, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  if (!UUID.test(id)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(branch)) return stay(prev, { error: "Pilih cabang yang membuat salinan.", values: keep(f) });
  return runWrite(prev, f, (db) => command(db, key, id, branch), () => ({ ok }), id);
}

export async function linkEvidenceAction(prev: DsrActionState, f: FormData): Promise<DsrActionState> {
  const id = str(f, "id");
  const kind = str(f, "link_kind") as LinkKind;
  const linkId = str(f, "link_id");
  const handoffRef = str(f, "handoff_ref") || null;
  const addressesRequest = f.get("addresses_request") === "on";
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (!LINK_KINDS.includes(kind) || !UUID.test(linkId)) return done(prev, { error: COPY.link_invalid_for_request, values: keep(f) });
  return runWrite(
    prev,
    f,
    (db) => linkDsrEvidence(db, id, { kind, linkId, handoffRef, addressesRequest }),
    () => ({ ok: "Bukti ditautkan." }),
    id,
  );
}

export async function closeDsrAction(prev: DsrActionState, f: FormData): Promise<DsrActionState> {
  const id = str(f, "id");
  const outcome = str(f, "outcome") as Outcome;
  const basisCode = str(f, "outcome_basis_code") as OutcomeBasisCode;
  const note = str(f, "outcome_note") || null;
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  if (!OUTCOMES.includes(outcome)) return done(prev, { error: COPY.outcome_required, values: keep(f) });
  if (!OUTCOME_BASES.includes(basisCode)) return done(prev, { error: COPY.basis_required, values: keep(f) });

  if (outcome === "withdrawn") {
    const withdrawalSource = str(f, "withdrawal_source") as Channel;
    const withdrawalAttestation = str(f, "withdrawal_attestation");
    if (!CHANNELS.includes(withdrawalSource) || withdrawalAttestation.length < 5) {
      return done(prev, { error: COPY.withdrawal_required, values: keep(f) });
    }
    return runWrite(
      prev,
      f,
      (db) => closeDsr(db, id, { outcome, basisCode, note, withdrawalSource, withdrawalAttestation }),
      () => ({ ok: "Permintaan ditutup sebagai dibatalkan pemohon." }),
      id,
    );
  }

  const deliveryChannel = str(f, "delivery_channel") as Channel;
  const deliveryConfirmedAt = parseWib(str(f, "delivery_confirmed_at"));
  const deliveryRef = str(f, "delivery_ref");
  if (!CHANNELS.includes(deliveryChannel) || !deliveryConfirmedAt || deliveryRef.length < 3) {
    return done(prev, { error: COPY.delivery_required, values: keep(f) });
  }
  return runWrite(
    prev,
    f,
    (db) => closeDsr(db, id, { outcome, basisCode, note, deliveryChannel, deliveryConfirmedAt, deliveryRef }),
    () => ({ ok: "Permintaan ditutup dan tanda terimanya tercatat." }),
    id,
  );
}
