// A refusal of a treatment (Permenkes 290/2008 Pasal 16(2): in writing; 0248) and the document of a signed consent or refusal. A refusal is a version of
// the plan's consent record, over chosen items: those items leave the consent and cannot start until the refusal ends and a consent is signed.
import { createHash } from "node:crypto";
import type pg from "pg";
import type { Json } from "../../../lib/command";
import { cutOff } from "../../../lib/whole-image";
import { sniff } from "../media/image";
import type { ConsentState } from "./consent";
import { call, command, ConsentError, type GuardianRelation, type Signer, SIGNATURE_MAX_BYTES, SIGNATURE_MIN } from "./consent";
import type { RefusalParts } from "./refusal-text";

export async function refusalParts(db: pg.ClientBase, visitId: string, planId: string): Promise<RefusalParts> {
  return (await call(() => db.query(`select procedure_refusal_text($1, $2) as r`, [visitId, planId]))).rows[0].r as RefusalParts;
}

export type RefusalInput = {
  visitId: string; planId: string; items: string[]; reason: string; signer: Signer; guardianName?: string; guardianRelation?: GuardianRelation;
  shown: string; // the text as it was read out (refusalText)
  signature: Buffer;
};
export async function refuseTreatment(db: pg.ClientBase, key: string, i: RefusalInput) {
  const s = Buffer.isBuffer(i.signature) && i.signature.length <= SIGNATURE_MAX_BYTES ? sniff(i.signature) : null;
  if (!s || s.contentType !== "image/png" || s.width < SIGNATURE_MIN.width || s.height < SIGNATURE_MIN.height || cutOff(i.signature)) throw new ConsentError("ERR_INVALID_INPUT", "signature");
  const p: Record<string, Json> = { signer: i.signer, items: [...new Set(i.items)].sort(), reason: i.reason.trim(), expected_hash: createHash("sha256").update(i.shown, "utf8").digest("hex") };
  if (i.signer === "guardian") {
    p.guardian_name = i.guardianName ?? "";
    p.guardian_relation = i.guardianRelation ?? "";
  }
  const sigHash = createHash("sha256").update(i.signature).digest("hex");
  const out = await command<string>(db, "procedure_refusal_capture", key, { visit_id: i.visitId, plan_id: i.planId, refusal: p, signature_sha256: sigHash }, async (c) =>
    (await c.query(`select procedure_refusal_capture($1, $2, $3::jsonb, $4) as r`, [i.visitId, i.planId, JSON.stringify(p), i.signature])).rows[0].r);
  return { consentId: out.result, replayed: out.replayed };
}

/** The patient changed their mind: the refusal ends and stays in the history. At any branch where the patient has an open visit. */
export async function endRefusal(db: pg.ClientBase, key: string, visitId: string, consentId: string, reason: string) {
  const out = await command(db, "procedure_refusal_end", key, { visit_id: visitId, consent_id: consentId, reason }, async (c) => {
    await c.query(`select procedure_refusal_end($1, $2, $3)`, [visitId, consentId, reason]);
    return null;
  });
  return { replayed: out.replayed };
}

// ── The signed document (GAPS N05.4) ─────────────────────────────────────────────────────────────
export type ConsentDocument = {
  consent_id: string; visit_id: string; version: number; state: ConsentState; refusal: boolean; text: string; content_hash: string;
  signer: Signer; guardian_name: string | null; guardian_relation: GuardianRelation | null; captured_at: string; captured_as: "doctor" | "nurse"; captured_by_name: string | null;
  explained_at?: string | null; explained_by_name?: string | null; // 0271: only when a doctor confirmed the explanation
  witness?: boolean; // 0276: who took the signature is a licensed doctor or nurse other than who explained
  withdrawal?: { text: string; signature: string | null; unsigned_reason: string | null; recorded_at: string; recorded_as: "doctor" | "nurse"; recorded_by_name: string | null } | null;
  superseded_at: string | null; withdrawn_at: string | null; withdraw_reason: string | null;
  patient: { name: string; mrn: string; birth_date: string | null }; clinic: string; branch_name: string; timezone: string; reader_name: string | null; // who opens it, for the foot of the print
};
/** The stored text, never the template of today. Audited (consent_document_viewed). */
export async function consentDocument(db: pg.ClientBase, consentId: string): Promise<ConsentDocument> {
  return (await call(() => db.query(`select consent_document($1) as r`, [consentId]))).rows[0].r as ConsentDocument;
}

export type VisitConsent = { id: string; version: number; state: ConsentState; refusal: boolean; captured_at: string; title: string | null };
/** The consents and refusals of one visit, for whoever reads the record there (row security: the clinical readers of the branch). */
export async function visitConsents(db: pg.ClientBase, visitId: string): Promise<VisitConsent[]> {
  return (await db.query(
    `select k.id, k.version, k.state, k.refuse_reason is not null as refusal, k.captured_at::text as captured_at, c.title
       from procedure_consents k left join care_plans c on c.tenant_id = k.tenant_id and c.id = k.plan_id
      where k.visit_id = $1 order by k.captured_at desc, k.id desc`, [visitId])).rows as VisitConsent[];
}
