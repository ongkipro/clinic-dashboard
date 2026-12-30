"use server";
// Pendaftaran Pasien actions (UX-4, PR-5, T-037): "Cari dulu" and Daftarkan. Each refuses a form
// rendered in another context first (HYG-009 B2-1). The identity number is normalised, sealed and
// indexed here and never returned: the action state carries only the sealed pair and a masked display
// for the "Buat Baru" confirmation (plan r1 P1-2), and the posted pair is verified before use (r2 P3-1).
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError, runCommand } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { CLINIC_CLOSED } from "../../../../lib/refusal-text";
import { EncryptionUnavailableError } from "../../../../lib/keys/runtime";
import {
  findMatches, identityIndexForSearch, type IdentityType, type Match, normaliseIdentity, normalisePhone, registerPatient, type RegistrationFields,
  sealIdentity, verifySealed,
} from "../../../../modules/patients/patients";
import { recordReferral, REFERRAL_REFUSAL } from "../../../../modules/crm/referrals/referrals";
import { recordSource } from "../../../../modules/crm/sources/sources";
import { isPatientSource } from "../../../../modules/crm/sources/labels";
import { SESSION_LOCKED, STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { NOT_READ, unsure } from "../../../../lib/unsure";
import { faults } from "./fields";

// Fields kept for a re-render after an error: never the identity number (plan r1 P1-2).
const KEEP = ["full_name", "birth_date", "sex", "phone", "identity_type", "no_identity_reason", "religion", "occupation", "education", "marital_status", "address", "branch_id", "g_name", "g_relation", "g_phone", "g_document", "source", "inviter", "inviter_name", "inviter_may_know"];

export type SearchState = { error?: string; matches?: Match[]; more?: boolean; searched?: boolean; values?: Record<string, string> };
export type RegisterState = {
  error?: string;
  // The refused inputs: name -> message (FormNotice and Field). The refusals and their rules are the same; this only locates them.
  fields?: Record<string, string>;
  values?: Record<string, string>;
  // The duplicate step: matches to choose from; for "duplicate_decision_required" a sealed identity to reuse.
  pause?: { code: "duplicate_identity" | "duplicate_decision_required"; matches: Match[]; sealed: { enc: string; bidx: string; masked: string } | null };
  // The key was used by a sending with other words: that patient stands, so this form has to begin again.
  sent?: true;
  done?: { patientId: string; mrn: string; name: string };
};

// The duplicate step, out of the command, so nothing is kept under its key (matches are patient data).
class Paused extends Error {
  constructor(readonly pause: NonNullable<RegisterState["pause"]>) { super("paused"); }
}
const keep = (f: FormData) => Object.fromEntries(KEEP.map((k) => [k, str(f, k)]).filter(([, v]) => v !== ""));
const COPY: Record<string, string> = {
  ...REFERRAL_REFUSAL,
  ERR_FORBIDDEN: "Pasien baru didaftarkan oleh front office atau CS pusat.",
  ERR_NOT_FOUND: "Pilih cabang pendaftaran.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: "Pasien ini sudah tersimpan tadi, dengan isian yang berbeda. Tekan Kembali ke Pencarian, lalu cari pasiennya.",
  ERR_VERSION_CONFLICT: "Pasien dengan identitas ini baru saja didaftarkan. Cari pasiennya.",
  ERR_INVALID_INPUT: "Ada data pasien yang belum benar. Periksa lagi.",
  guardian_required: "Pasien di bawah 18 tahun atau bayi baru lahir wajib punya wali.",
  required_fields: "Lengkapi jenis kelamin, agama, pekerjaan, pendidikan dan status perkawinan.",
  keys: "Nomor identitas belum bisa disimpan dengan aman, jadi pendaftaran dengan nomor identitas belum bisa dilakukan. Hubungi KlinikMu.",
  golive: "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.",
};

export async function searchAction(_p: SearchState, f: FormData): Promise<SearchState> {
  const by = str(f, "by");
  const rc = await requestContext();
  // In place: "Pasien baru" on the same page may be half filled.
  if (rc.kind === "redirect" && rc.to === "/terkunci") return { error: SESSION_LOCKED, values: { by } };
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  const q = str(f, "q");
  const values = { by };
  if (q.length < 2) return { error: "Isi kata pencarian.", values };
  try {
    const matches = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      if (by === "phone") return normalisePhone(q) ? findMatches(db, { phone: q }) : null;
      if (by === "mrn") return findMatches(db, { mrn: q });
      if (by === "nik") {
        const n = normaliseIdentity("nik", q);
        if (!n) return null;
        const bidx = await identityIndexForSearch(db, rc.active.context.tenantId, "nik", n);
        return bidx ? findMatches(db, { identityBidx: bidx }) : [];
      }
      return findMatches(db, { name: q });
    });
    // The query itself is never echoed back (PR-76: request body only, no logs).
    if (matches === null) return { error: by === "nik" ? "NIK terdiri dari 16 angka. Periksa lagi." : "Nomor HP belum benar. Contoh: 081234567890.", values };
    return { matches: matches.slice(0, 20), more: matches.length > 20, searched: true, values };
  } catch (e) {
    if (e instanceof EncryptionUnavailableError) return { error: COPY.keys, values };
    if (e instanceof CommandError) return { error: COPY[e.code] ?? COPY.ERR_FORBIDDEN, values };
    return { error: unsure("pasien/baru", e, NOT_READ), values };
  }
}

export async function registerAction(_p: RegisterState, f: FormData): Promise<RegisterState> {
  const values = keep(f);
  const refuse = (error: string, field: string): RegisterState => ({ error, fields: { [field]: error }, values });
  const type = str(f, "identity_type") as IdentityType;
  // Review r1 P3-3: every field before any duplicate pause (the database checks them too, and the age of a minor there alone). The pair of a paused form is verified below.
  const wrong = faults((name) => str(f, name), { sealed: str(f, "decision") === "new" && str(f, "sealed_enc") !== "" && str(f, "sealed_bidx") !== "" });
  if (wrong) return { ...wrong, values };
  const guardianName = str(f, "g_name");
  const fields: RegistrationFields = {
    full_name: str(f, "full_name"), birth_date: str(f, "birth_date"), sex: str(f, "sex") as RegistrationFields["sex"], phone: str(f, "phone"),
    identity_type: type, no_identity_reason: str(f, "no_identity_reason") || null, religion: str(f, "religion"), occupation: str(f, "occupation"),
    education: str(f, "education"), marital_status: str(f, "marital_status"), address: str(f, "address") || null,
    branch_id: UUID.test(str(f, "branch_id")) ? str(f, "branch_id") : null,
    guardian: guardianName ? { name: guardianName, relation: str(f, "g_relation"), phone: str(f, "g_phone") || null, document: str(f, "g_document") || null } : null,
  };
  const decision = str(f, "decision") === "new" ? "new" : null;
  const rc = await requestContext();
  if (rc.kind === "redirect" && rc.to === "/terkunci") return { error: SESSION_LOCKED, values };
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, values };
  if (!rc.active.context.activeBranchId && !fields.branch_id) return refuse(COPY.ERR_NOT_FOUND, "branch_id"); // the form chooses no branch by itself
  const tenantId = rc.active.context.tenantId;
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: "Formulir kedaluwarsa. Muat ulang halaman lalu coba lagi.", values };
  try {
    const out = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      let sealed: { enc: string; bidx: string; masked: string } | null = null;
      if (type !== "newborn_via_guardian") {
        const postedEnc = str(f, "sealed_enc");
        const postedBidx = str(f, "sealed_bidx");
        if (decision === "new" && postedEnc && postedBidx) {
          // The confirmation reuses the sealed pair; it must open and index to itself (r2 P3-1).
          const masked = await verifySealed(db, tenantId, type, postedEnc, postedBidx);
          if (!masked) return refuse("Nomor identitas belum terbaca. Isi sekali lagi.", "identity_number");
          sealed = { enc: postedEnc, bidx: postedBidx, masked };
        } else {
          const n = normaliseIdentity(type, str(f, "identity_number"));
          if (!n) return refuse(type === "nik" ? "NIK terdiri dari 16 angka. Periksa lagi." : "Nomor identitas belum benar.", "identity_number");
          sealed = await sealIdentity(db, tenantId, type, n);
        }
      }
      // One key per form (forms.tsx): a sending whose answer was lost comes again (Next repeats it by itself too) and gets the patient it made, never a second
      // record. Only a registration is kept under the key: a refusal or a pause undoes the claim. The number goes in as its blind index; the decision
      // stays out, since the form no longer asks for it after an unknown outcome.
      const inviter = ["", "referral"].includes(str(f, "source")) ? str(f, "inviter") : "";
      const mayKnow = f.get("inviter_may_know") === "on";
      const source = str(f, "source") || (inviter ? "referral" : "");
      const leadId = UUID.test(str(f, "source_lead")) ? str(f, "source_lead") : null;
      const body = { fields, identity: sealed?.bidx ?? null, inviter, mayKnow, source, leadId };
      const made = await runCommand(db, { command: "patient_register", key, body }, async () => {
        const r = await registerPatient(db, fields, sealed ? { enc: sealed.enc, bidx: sealed.bidx } : null, decision);
        if (!r.ok) throw new Paused({ code: r.code, matches: r.matches, sealed: r.code === "duplicate_decision_required" ? sealed : null });
        // Diajak oleh (q-market-7), in the same transaction: a refusal here registers nobody
        if (inviter) {
          if (!UUID.test(inviter)) throw new CommandError("ERR_INVALID_INPUT");
          await recordReferral(db, crypto.randomUUID(), { patientId: r.patientId }, { inviterId: inviter, mayKnow });
        }
        // Tahu klinik dari mana? (0377); a chosen inviter alone already says Rujukan
        if (source) {
          if (!isPatientSource(source)) throw new CommandError("ERR_INVALID_INPUT");
          await recordSource(db, crypto.randomUUID(), { patientId: r.patientId, source, leadId });
        }
        return { patientId: r.patientId, mrn: r.mrn };
      }).catch((e) => { if (e instanceof Paused) return e; throw e; }); // here, not outside: the clinic's own key that sealed the number may be new and has to stay
      if (made instanceof Paused) return { pause: made.pause } as RegisterState;
      if (!made.ok) throw made.error;
      return { done: { ...made.result, name: fields.full_name } } as RegisterState;
    });
    return { ...out, values: out.done ? undefined : values };
  } catch (e) {
    if (e instanceof EncryptionUnavailableError) return { error: COPY.keys, values };
    if (e instanceof GoLiveBlockedError) return { error: COPY.golive, values };
    if (e instanceof CommandError) {
      const reason = (e as { reason?: string }).reason;
      return { error: (reason && COPY[reason]) || COPY[e.code] || COPY.ERR_FORBIDDEN, values, ...(e.code === "ERR_IDEMPOTENCY_CONFLICT" ? { sent: true } : {}) };
    }
    return { error: unsure("pasien-baru register", e, "Pendaftaran belum pasti tersimpan. Tekan Daftarkan sekali lagi: bila sudah tersimpan, pasien yang sama ditampilkan dan tidak tercatat dua kali."), values };
  }
}
