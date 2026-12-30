"use server";
// Permintaan Klinis actions (UX-27, PR-45; T-056): Usul Permintaan, Setujui / Tolak, Batalkan, and the doctor's
// Tukar Sesi Paket decision (HYG-AUDIT-22, BILL-11). Each refuses a form rendered in another context first (HYG-009
// B2-1), carries the form's idempotency key (rotated after every known answer: n; kept after an unknown outcome so a
// retry replays, the kasir rule), and lets the database decide authority and validity.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { cancelRequest, createRequest, decideRequest, type DoseUnit, type RequestKind } from "../../../modules/clinical/requests/requests";
import { decideSubstitution } from "../../../modules/packages/packages";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { known } from "../kasir/retry"; // HYG-AUDIT-89 (BTN-02): the kasir rule, idempotency conflict included
import { KIND_LABEL, UNIT_LABEL } from "./labels";
import { parseQtyId } from "../../../modules/import/sheet";

// saved counts the sent requests of Usul Permintaan: its fields clear after one is sent and stay after a refusal.
export type RequestFormState = { saved?: number; error?: string; ok?: string; n?: number; id?: string; consentOpened?: string };

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan ini pada permintaan klinis.",
  ERR_NOT_FOUND: "Permintaan, pasien, atau rencana tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Permintaan atau rencana sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_APPROVER_IS_REQUESTER: "Anda pengaju, jadi tidak dapat memutuskan permintaan sendiri.",
};
const REASON: Record<string, string> = {
  nurse_delegation_not_configured: "Delegasi keputusan untuk perawat belum diatur. Minta dokter atau penanggung jawab klinik memutuskan.",
  bc_may_not_set_dose: "Beauty Consultant tidak menentukan dosis.",
  version_changed: "Ubah Rencana memakai item yang sama; untuk item lain pilih Tukar Layanan.",
  no_change: "Tidak ada yang berubah dari item rencana.",
  same_item: "Tukar Layanan harus memilih item lain.",
  item_request_pending: "Item ini sudah punya permintaan yang menunggu keputusan.",
  item_removed: "Item rencana ini sudah dihapus.",
  item_started: "Tindakan untuk item ini sudah dimulai atau selesai di kunjungan ini, jadi tidak dapat diubah atau ditukar. Bila perlu tindakan lagi, ajukan Tindakan Tambahan.",
  visit_closed: "Kunjungan sudah ditutup.",
  plan_closed: "Rencana sudah ditutup.",
  no_examination: "Pemeriksaan untuk kunjungan ini belum dimulai.",
  // 0662: said to the doctor who approves, who can only approve or refuse
  service_not_here: "Belum disetujui. Layanan ini belum tersedia di cabang ini. Tolak permintaan ini, atau minta Admin Pusat menambahkannya di Data Cabang, bagian Layanan Tersedia.",
  item_stopped: "Belum disetujui. Produk ini sudah dihentikan di Stok. Tolak permintaan ini, lalu minta pengusul memilih produk lain.",
  decided: "Permintaan ini sudah diputuskan.",
  reason: "Tulis alasan penolakan (minimal 3 huruf).",
  // Tukar Sesi Paket (package_substitution_decide)
  substitution_decided: "Permintaan ini sudah diputuskan atau sesinya berubah. Muat ulang halaman.",
  session_changed: "Permintaan ini sudah diputuskan atau sesinya berubah. Muat ulang halaman.",
  package_not_sold_now: "Paket di permintaan ini sudah tidak dijual. Tolak permintaannya, atau ajukan dengan item lain.",
};
const next = (p: RequestFormState, s: RequestFormState): RequestFormState => ({ saved: p.saved, ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-95: a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep after an
// unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: RequestFormState, s: RequestFormState): RequestFormState => ({ saved: p.saved, ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("permintaan", e);
};
async function run<R>(p: RequestFormState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<R>, extra?: (r: R) => Partial<RequestFormState>): Promise<RequestFormState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    // Unknown outcome: keep n (and so the form's key) so a retry replays (the kasir rule, HYG-AUDIT-22).
    if (!known(e)) return { ...p, error: message(e), ok: undefined, n: p.n ?? 0 };
    return next(p, { error: message(e) });
  }
  revalidatePath("/permintaan", "layout");
  return next(p, { ok, ...(extra ? extra(r) : {}) });
}

const int = (s: string) => (/^[0-9]{1,4}$/.test(s) ? Number(s) : NaN);
// Usul Permintaan. The dose is entered in its unit with up to six decimals and stored in micro-units.
export async function createRequestAction(p: RequestFormState, f: FormData): Promise<RequestFormState> {
  const visit = str(f, "visit");
  const plan = str(f, "plan");
  const kind = str(f, "kind") as RequestKind;
  const version = str(f, "version");
  const target = str(f, "target");
  const stage = int(str(f, "stage"));
  const qty = int(str(f, "qty"));
  const reason = str(f, "reason");
  // Round 4: one number rule ("." thousands, "," decimal); a dose keeps its six decimals (micro-units, no float maths).
  const doseNorm = str(f, "dose") === "" ? "" : parseQtyId(str(f, "dose"), 6, 1000) ?? "x";
  const doseText = doseNorm;
  const unit = str(f, "dose_unit");
  if (!UUID.test(visit) || !UUID.test(plan)) return stay(p, { error: "Pilih pasien dan rencana." });
  if (!(kind in KIND_LABEL)) return stay(p, { error: "Pilih jenis permintaan." });
  if (!UUID.test(version)) return stay(p, { error: "Pilih item." });
  if (kind !== "addition" && !UUID.test(target)) return stay(p, { error: "Pilih item rencana yang diubah." });
  if (!(stage >= 1 && stage <= 20) || !(qty >= 1 && qty <= 1000)) return stay(p, { error: "Isi tahap 1 sampai 20 dan jumlah 1 sampai 1.000." });
  if (reason.length < 3) return stay(p, { error: "Tulis alasan (minimal 3 huruf)." });
  let dose: { doseMicro: number; doseUnit: DoseUnit } | null = null;
  if (doseText || unit) {
    if (!/^[0-9]{1,4}(\.[0-9]{1,6})?$/.test(doseText) || !(unit in UNIT_LABEL)) return stay(p, { error: "Tulis dosis dan satuannya (koma desimal, contoh: 0,5)." });
    const [i, d = ""] = doseText.split(".");
    dose = { doseMicro: Number(i) * 1_000_000 + Number(d.padEnd(6, "0")), doseUnit: unit as DoseUnit };
  }
  return run(p, f, "Permintaan dikirim ke dokter.", (db, key) => createRequest(db, key, visit, {
    kind, planId: plan, catalogVersionId: version, stage, qty, reason, ...(kind !== "addition" ? { targetItemId: target } : {}), ...(dose ?? {}),
  }), (r) => ({ id: r.requestId, saved: (p.saved ?? 0) + 1 }));
}

export async function decideRequestAction(p: RequestFormState, f: FormData): Promise<RequestFormState> {
  const request = str(f, "request");
  const decision = str(f, "decision");
  const reason = str(f, "reason");
  if (!UUID.test(request)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (decision !== "approve" && decision !== "decline") return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (decision === "decline" && reason.length < 3) return stay(p, { error: REASON.reason });
  const visit = str(f, "visit");
  return run(p, f, decision === "approve" ? "Permintaan disetujui; rencana diperbarui dan kasir diberi tahu." : "Permintaan ditolak.",
    (db, key) => decideRequest(db, key, request, decision === "approve", decision === "decline" ? reason : null),
    (r) => (r.state === "approved" && r.consent !== "active" && UUID.test(visit) ? { consentOpened: visit } : {}));
}

export async function cancelRequestAction(p: RequestFormState, f: FormData): Promise<RequestFormState> {
  const request = str(f, "request");
  if (!UUID.test(request)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, "Permintaan dibatalkan.", (db, key) => cancelRequest(db, key, request));
}

// Tukar Sesi Paket (HYG-AUDIT-22, 19 §2.7, BILL-11): the doctor or facility head of the branch approves or declines a
// package-session swap that Kasir asked. The database decides (package_substitution_decide: role, branch, never the
// requester; a cheaper approval moves the difference to the patient's balance once, a dearer one is billed in Kasir).
export async function decideSubstitutionAction(p: RequestFormState, f: FormData): Promise<RequestFormState> {
  const id = str(f, "substitution");
  const decision = str(f, "decision");
  const reason = str(f, "reason");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (decision !== "approve" && decision !== "decline") return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (decision === "decline" && (reason.length < 3 || reason.length > 500)) return stay(p, { error: "Tulis alasan penolakan (3 sampai 500 huruf)." });
  const out = await run(p, f, decision === "approve" ? "Tukar sesi disetujui." : "Tukar sesi ditolak.",
    (db, key) => decideSubstitution(db, key, id, decision === "approve", decision === "decline" ? reason : null));
  if (out.ok) revalidatePath("/kasir", "layout");
  return out;
}
