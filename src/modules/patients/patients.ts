// Patient registration (PR-5, DATA-8, DATA-13; T-037). Every call runs inside withTenantContext. The
// identity number (NIK 16 digits, passport, KITAS) is normalised, encrypted under the tenant data key
// and blind-indexed here; only the sealed value and the index reach the database (patient_register,
// migration 0057). The number is never logged, returned, put in an event or an error message.
import type pg from "pg";
import { blindIndex, decryptField, encryptField, type KekRing, type TenantKeys } from "../../lib/keys/envelope";
import { ensureTenantKeys, requireKekRing, tenantKeys } from "../../lib/keys/runtime";
import { CommandError, runCommand } from "../../lib/command";
import { bindResidencyContext } from "../platform/residency";
import { assertProductionGoLive, GoLiveBlockedError } from "../vendor/profile/profile";
import { refusals } from "../refusals";
import { type IdentityType, normaliseIdentity } from "./normalise";

export const IDENTITY_PURPOSE = "patient.identity";
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_VERSION_CONFLICT", "ERR_INVALID_INPUT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]);

export class PatientError extends CommandError {}
export const { call } = refusals(PatientError, KNOWN);

export { type IdentityType, normaliseIdentity, normalisePhone } from "./normalise";

// A masked display of the identity number: the last four characters only.
export const maskIdentity = (normalised: string) => `${"•".repeat(Math.max(normalised.length - 4, 0))}${normalised.slice(-4)}`;

export type Sealed = { enc: string; bidx: string; masked: string };

const indexOf = (r: KekRing, keys: TenantKeys, type: IdentityType, normalised: string) => blindIndex(r, keys, IDENTITY_PURPOSE, `${type}:${normalised}`);

// Seals a normalised identity number for a write (creates the tenant data key at the first write).
export async function sealIdentity(db: pg.ClientBase, tenantId: string, type: IdentityType, normalised: string): Promise<Sealed> {
  const r = requireKekRing();
  const keys = await ensureTenantKeys(db, r, tenantId);
  return { enc: encryptField(r, keys, IDENTITY_PURPOSE, normalised), bidx: indexOf(r, keys, type, normalised), masked: maskIdentity(normalised) };
}

// The blind index for a search; null when the tenant has no key yet (then nothing is encrypted, so
// nothing can match) — a read never creates a key (plan r1 open point 1).
export async function identityIndexForSearch(db: pg.ClientBase, tenantId: string, type: IdentityType, normalised: string): Promise<string | null> {
  const r = requireKekRing();
  const keys = await tenantKeys(db, tenantId);
  return keys ? indexOf(r, keys, type, normalised) : null;
}

// A sealed pair posted back by the duplicate step: it must open under the tenant key and index to the
// posted index, or it was tampered with (plan r2 P3-1). Returns the masked display.
export async function verifySealed(db: pg.ClientBase, tenantId: string, type: IdentityType, enc: string, bidx: string): Promise<string | null> {
  const r = requireKekRing();
  const keys = await tenantKeys(db, tenantId);
  if (!keys) return null;
  try {
    const value = decryptField(r, keys, IDENTITY_PURPOSE, enc);
    const n = normaliseIdentity(type, value);
    return n && n === value && indexOf(r, keys, type, n) === bidx ? maskIdentity(n) : null;
  } catch {
    return null;
  }
}

// Whether this clinic may register patients now (0226): asked before the form is shown, for the two registering roles.
export type RegistrationState = "open" | "not_live" | "suspended";
export async function registrationState(db: pg.ClientBase): Promise<RegistrationState> {
  try {
    await assertProductionGoLive(db);
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return "not_live";
    throw e;
  }
  await bindResidencyContext(db);
  return (await call(() => db.query(`select patient_registration_state() as r`))).rows[0].r as RegistrationState;
}

export type Match = { id: string; mrn: string; fullName: string; birthYear: number; maskedPhone: string | null };
const matches = (j: unknown): Match[] =>
  ((j as { id: string; mrn: string; full_name: string; birth_year: number; masked_phone: string | null }[]) ?? [])
    .map((m) => ({ id: m.id, mrn: m.mrn, fullName: m.full_name, birthYear: m.birth_year, maskedPhone: m.masked_phone }));

export type RegistrationFields = {
  full_name: string; birth_date: string; sex: "female" | "male"; phone: string;
  identity_type: IdentityType; no_identity_reason?: string | null;
  religion: string; occupation: string; education: string; marital_status: string; address?: string | null;
  branch_id?: string | null;
  guardian?: { name: string; relation: string; phone?: string | null; document?: string | null } | null;
};
export type RegisterResult =
  | { ok: true; patientId: string; mrn: string }
  | { ok: false; code: "duplicate_identity" | "duplicate_decision_required"; matches: Match[] };

// Registers with an already sealed identity (or none for a newborn). The production go-live gate
// (ARCH-10) runs first; the database decides roles, the tenant lifecycle, the guardian and duplicates.
export async function registerPatient(
  db: pg.ClientBase,
  fields: RegistrationFields,
  sealed: { enc: string; bidx: string } | null,
  decision: "new" | null,
): Promise<RegisterResult> {
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  const r = await call(() =>
    db.query(`select patient_register($1::jsonb, $2, $3, $4) as r`, [JSON.stringify(fields), sealed?.enc ?? null, sealed?.bidx ?? null, decision]),
  );
  const j = r.rows[0].r;
  return j.ok ? { ok: true, patientId: j.patient_id, mrn: j.mrn } : { ok: false, code: j.code, matches: matches(j.matches) };
}

// ── A caller (owner question 12, GAPS N03; migration 0226) ───────────────────────────────────────────
// Front office and central CS book somebody new with name, phone, birth date and sex. The patient is stored as an online booking stores one:
// no identity number, social data "belum_diisi"; both are completed at the first visit (Lengkapi NIK, Ubah Data). Under 18 the full form with
// the guardian is needed (minor_full_form). A possible duplicate is a pause, never a stored answer: the idempotency record holds ids only.
export type CallerFields = { full_name: string; birth_date: string; sex: string; phone: string; branch_id: string };
class DuplicatePause extends Error {
  constructor(readonly found: unknown) {
    super("duplicate_decision_required");
  }
}
export async function registerCaller(db: pg.ClientBase, key: string, fields: CallerFields, decision: "new" | null): Promise<RegisterResult> {
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  try {
    const out = await call(() =>
      runCommand<{ patient_id: string; mrn: string }>(db, { command: "patient_register_caller", key, body: { ...fields, decision } }, async (c) => {
        const j = (await c.query(`select patient_register_caller($1::jsonb, $2) as r`, [JSON.stringify(fields), decision])).rows[0].r;
        if (!j.ok) throw new DuplicatePause(j.matches);
        return { patient_id: j.patient_id, mrn: j.mrn };
      }),
    );
    if (!out.ok) throw out.error;
    return { ok: true, patientId: out.result.patient_id, mrn: out.result.mrn };
  } catch (e) {
    if (e instanceof DuplicatePause) return { ok: false, code: "duplicate_decision_required", matches: matches(e.found) };
    throw e;
  }
}

// Cari dulu (19:53), FO and CS: by phone, name (with birth date), MRN or the identity index.
export async function findMatches(
  db: pg.ClientBase,
  q: { phone?: string | null; name?: string | null; birthDate?: string | null; mrn?: string | null; identityBidx?: string | null },
): Promise<Match[]> {
  const r = await call(() =>
    db.query(`select patient_matches($1, $2, $3::date, $4, $5) as r`, [q.phone ?? null, q.name ?? null, q.birthDate ?? null, q.mrn ?? null, q.identityBidx ?? null]),
  );
  return matches(r.rows[0].r);
}

// Stored types also include the two registrations made without staff (public booking 0137, opening import 0141).
export type StoredIdentityType = IdentityType | "online_pending" | "opening_import";
export type GuardianInput = { name: string; relation: string; phone: string | null; document: string | null };
export type PatientView = {
  id: string; mrn: string; fullName: string; birthDate: string; sex: string; identityType: StoredIdentityType; religion: string; occupation: string;
  education: string; maritalStatus: string; address: string | null; registeredBranchId: string; createdAt: string; phone: string | null;
  guardians: { id: string; name: string; relation: string; phone: string | null; document: string | null }[]; // document: which paper was seen
};
// One patient for an identity reader, or null (scenario PR-1: every not-found is audited in the caller's
// tenant; the caller must let the transaction commit).
export async function getPatient(db: pg.ClientBase, id: string): Promise<PatientView | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const j = (await call(() => db.query(`select patient_get($1) as r`, [id]))).rows[0].r;
  if (!j) return null;
  return {
    id: j.id, mrn: j.mrn, fullName: j.full_name, birthDate: j.birth_date, sex: j.sex, identityType: j.identity_type, religion: j.religion,
    occupation: j.occupation, education: j.education, maritalStatus: j.marital_status, address: j.address, registeredBranchId: j.registered_branch_id,
    createdAt: j.created_at, phone: j.phone, guardians: j.guardians,
  };
}

// ── Ubah Data (UX-29 17:235, PRIV-2; HYG-AUDIT-22, migration 0158) ─────────────────────────────────
// The demographic snapshot patient_update compares and records. Identity number, identity type and guardians are not
// edited here. Phone is the primary contact point (E.164), address plain text, as patient_register stores them.
export type PatientEdit = {
  full_name: string; birth_date: string; sex: string; religion: string; occupation: string; education: string;
  marital_status: string; address: string | null; phone: string | null;
};
// Who may edit: the ● "Patient identity" roles of 07:41 (patient_update decides; this only hides the form from other roles).
export const PATIENT_EDITORS = ["owner", "manager", "facility_head", "records_officer", "fo_cashier", "doctor"] as const;

export const editSnapshot = (p: PatientView): PatientEdit => ({
  full_name: p.fullName, birth_date: p.birthDate, sex: p.sex, religion: p.religion, occupation: p.occupation, education: p.education,
  marital_status: p.maritalStatus, address: p.address, phone: p.phone,
});

// One edit: `before` is the snapshot the form showed (a difference is ERR_VERSION_CONFLICT patient_changed). The
// database records a revision (who, role, when, reason, kind, before/after), rewrites the row and audits patient_updated.
// The idempotency key makes a retry replay; the stored result holds the revision number and field names only.
// `kind` (0169, Permenkes 24/2022 Pasal 30(7)): "change" = the data really changed (new phone, new address), always direct;
// "error_fix" = a wrong input. For a field input more than 2x24 h ago only the records officer or the facility head may: change
// an identity field (name, birth date, sex) whatever the kind (late_identity_needs_records_officer), or fix any other field
// (late_admin_fix_needs_records_officer).
export const PATIENT_EDIT_KINDS = ["change", "error_fix"] as const;
export type PatientEditKind = (typeof PATIENT_EDIT_KINDS)[number];
export async function updatePatient(db: pg.ClientBase, key: string, patientId: string, before: PatientEdit, after: PatientEdit, reason: string, kind: PatientEditKind) {
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  const out = await call(() =>
    runCommand<{ revision: number; changed: string[] }>(db, { command: "patient_update", key, body: { patient_id: patientId, before, after, reason, kind } }, async (c) =>
      (await c.query(`select patient_update($1, $2::jsonb, $3::jsonb, $4, $5) as r`, [patientId, JSON.stringify(before), JSON.stringify(after), reason, kind])).rows[0].r),
  );
  if (!out.ok) throw out.error;
  return { revision: out.result.revision, changed: out.result.changed, replayed: out.replayed };
}

// ── Koreksi NIK (HYG-AUDIT-57, migration 0170; DEC-159, Permenkes 24/2022 Pasal 30(6)-(7)) ─────────────────
// A wrongly entered NIK: validated as registration does (16 digits), sealed under the tenant data key with a fresh blind index
// here; the database decides the rest: within 2x24 h of the NIK's input the registering roles (front office, central CS) correct
// it, the records officer and the facility head at any time and only they afterwards (late_identity_needs_records_officer); a NIK
// of another patient of the tenant is refused (duplicate_identity); a revision keeps the sealed old and new values; the SATUSEHAT
// identity is matched again. The number never reaches the command body (the idempotency fingerprint holds the keyed blind index),
// a log, an event, the audit row or the result.
export const NIK_CORRECTORS = ["fo_cashier", "central_cs", "records_officer", "facility_head"] as const;
// HYG-AUDIT-28 (0172): the same command completes the NIK of a patient registered without a number (first input: no 2x24 h
// limit, revision changed = identity_type + identity_number, audit patient_identity_completed); passport / KITAS stay refused.
export const NIK_COMPLETABLE: readonly StoredIdentityType[] = ["online_pending", "opening_import", "newborn_via_guardian"];
// `mode` is what the form showed: "complete" (Lengkapi NIK) or "correct" (Koreksi NIK); a mismatch with the stored state is
// refused (identity_changed), so a stale form never completes or corrects the other way.
export async function correctIdentity(db: pg.ClientBase, key: string, tenantId: string, patientId: string, rawNik: string, reason: string, mode: "complete" | "correct" = "correct") {
  const n = normaliseIdentity("nik", rawNik);
  if (!n) throw new PatientError("ERR_INVALID_INPUT", "nik_format");
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  const sealed = await sealIdentity(db, tenantId, "nik", n);
  const out = await call(() =>
    runCommand<{ revision: number; rematch: boolean; completed: boolean }>(db, { command: "patient_identity_correct", key, body: { patient_id: patientId, identity_bidx: sealed.bidx, reason, mode } }, async (c) =>
      (await c.query(`select patient_identity_correct($1, $2, $3, $4, $5) as r`, [patientId, sealed.enc, sealed.bidx, reason, mode])).rows[0].r),
  );
  if (!out.ok) throw out.error;
  return { revision: out.result.revision, rematch: out.result.rematch, completed: out.result.completed, masked: sealed.masked, replayed: out.replayed };
}

// ── Wali (wave 37, migration 0666) ───────────────────────────────────────────────────────────────────
// Add (id null, fields object), correct (both) or end (id, fields null, reason) a guardian. History stays:
// correcting ends the old row and inserts a new one; ending sets ended_at. Every write records a revision and an audit row.
export async function writeGuardian(
  db: pg.ClientBase,
  key: string,
  patientId: string,
  g: { id: string | null; fields: GuardianInput | null; reason?: string },
) {
  await assertProductionGoLive(db);
  await bindResidencyContext(db);
  const out = await call(() =>
    runCommand<{ guardian_id: string | null; revision: number }>(
      db,
      { command: "patient_guardian_write", key, body: { patient_id: patientId, guardian_id: g.id, fields: g.fields, reason: g.reason ?? null } },
      async (c) =>
        (await c.query(`select patient_guardian_write($1, $2, $3::jsonb, $4) as r`, [
          patientId,
          g.id,
          g.fields ? JSON.stringify(g.fields) : null,
          g.reason ?? null,
        ])).rows[0].r,
    ),
  );
  if (!out.ok) throw out.error;
  return { guardianId: out.result.guardian_id, replayed: out.replayed };
}

// ── Lengkapi Data (front desk walk of 24 December) ───────────────────────────────────────────────────
// What a caller or an online patient was not asked, filled in at the first visit in one step: the guardian (first, when under 18 without one),
// the social data and address through patient_update (kind "change") and the first NIK through patient_identity_correct ("complete"). Both rules
// stay in the database; one transaction, so a refused part leaves nothing half saved. `keys`: one idempotency key per command.
export const COMPLETE_REASON = "Dilengkapi saat pasien datang";
export async function completePatient(
  db: pg.ClientBase,
  keys: { data: string; nik: string; guardian?: string },
  tenantId: string,
  patientId: string,
  before: PatientEdit,
  filled: Partial<PatientEdit>,
  rawNik: string | null,
  guardian: GuardianInput | null = null,
) {
  const g = guardian ? await writeGuardian(db, keys.guardian ?? "", patientId, { id: null, fields: guardian }) : null;
  const after = { ...before, ...filled };
  const data = (Object.keys(before) as (keyof PatientEdit)[]).some((k) => before[k] !== after[k])
    ? await updatePatient(db, keys.data, patientId, before, after, COMPLETE_REASON, "change") : null;
  const nik = rawNik ? await correctIdentity(db, keys.nik, tenantId, patientId, rawNik, COMPLETE_REASON, "complete") : null;
  return { changed: data?.changed ?? [], masked: nik?.masked ?? null, guardianId: g?.guardianId ?? null };
}
