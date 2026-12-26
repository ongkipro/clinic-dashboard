// The rules of the consent sheet that a facility head switches on per branch from a date (0271; CLINICAL-23, 24, 26), the doctor's "sudah menjelaskan", and the
// written withdrawal. Off by default: the text of before stays and a missing explanation only warns. The database decides authority.
import { createHash } from "node:crypto";
import type pg from "pg";
import type { Json } from "../../../lib/command";
import { cutOff } from "../../../lib/whole-image";
import { sniff } from "../media/image";
import { call, command, ConsentError, SIGNATURE_MAX_BYTES, SIGNATURE_MIN, type Signer } from "./consent";

export const CONSENT_RULES = ["text", "bc_body_photos"] as const;
export type ConsentRule = (typeof CONSENT_RULES)[number];
export type RuleState = { on: boolean; from: string | null; read_by: string | null; read_on: string | null; responsible: string | null; responsible_on: string | null; reason: string | null; set_at: string | null; set_by: string | null };
/** `text` and `withdrawal`: both texts with an example; `without_text`: risky services that still print the standard sentence; `incomplete`: an own text without a line
 *  the law names. `responsible`: who switched the text on for the clinic (0335); `read_by`: a lawyer, when there was one. */
export type ConsentRules = { today: string; branch_id: string; rules: Record<ConsentRule, RuleState>; text: string; withdrawal: string; without_text: { item_id: string; name: string }[]; incomplete: { item_id: string; name: string; missing: string[] }[] };
export async function consentRules(db: pg.ClientBase): Promise<ConsentRules> {
  return (await call(() => db.query(`select consent_rules() as r`))).rows[0].r as ConsentRules;
}
/** `from` null switches the rule off. The text needs the responsible doctor's own name and the day it was read; a lawyer's name is optional. */
export async function setConsentRule(db: pg.ClientBase, key: string, branchId: string, i: { rule: ConsentRule; from: string | null; reason: string; responsible?: string; responsibleOn?: string; lawyer?: string }) {
  const p: Record<string, Json> = { rule: i.rule, reason: i.reason, ...(i.from ? { from: i.from } : {}), ...(i.from && i.rule === "text" ? { responsible: i.responsible ?? "", responsible_on: i.responsibleOn ?? "", ...(i.lawyer ? { lawyer: i.lawyer } : {}) } : {}) };
  const out = await command<string>(db, "consent_rule_set", key, { branch_id: branchId, rule: p }, async (c) =>
    (await c.query(`select consent_rule_set($1, $2::jsonb) as r`, [branchId, JSON.stringify(p)])).rows[0].r);
  return { ruleId: out.result, replayed: out.replayed };
}

/** The doctor confirms having explained the sheet as shown (`baseHash`); `scopes`: product and area per plan item, under the new text. */
export async function confirmExplanation(db: pg.ClientBase, key: string, i: { visitId: string; planId: string; baseHash: string; scopes?: Record<string, string> }) {
  const p: Record<string, Json> = { base_hash: i.baseHash, scopes: i.scopes ?? {} };
  const out = await command<string>(db, "procedure_explanation_confirm", key, { visit_id: i.visitId, plan_id: i.planId, explanation: p }, async (c) =>
    (await c.query(`select procedure_explanation_confirm($1, $2, $3::jsonb) as r`, [i.visitId, i.planId, JSON.stringify(p)])).rows[0].r);
  return { explanationId: out.result, replayed: out.replayed };
}

export type WithdrawalText = { text: string; content_hash: string; signer: Signer; signer_name: string; visit_id: string; recorded: boolean };
export async function withdrawalText(db: pg.ClientBase, consentId: string): Promise<WithdrawalText> {
  return (await call(() => db.query(`select consent_withdrawal_text($1) as r`, [consentId]))).rows[0].r as WithdrawalText;
}
/** Signed by who consented, or `unsignedReason` when they will not sign. One paper per consent. */
export async function signWithdrawal(db: pg.ClientBase, key: string, i: { consentId: string; expectedHash: string; signature?: Buffer; unsignedReason?: string }) {
  if (i.signature) {
    const s = Buffer.isBuffer(i.signature) && i.signature.length <= SIGNATURE_MAX_BYTES ? sniff(i.signature) : null;
    if (!s || s.contentType !== "image/png" || s.width < SIGNATURE_MIN.width || s.height < SIGNATURE_MIN.height || cutOff(i.signature)) throw new ConsentError("ERR_INVALID_INPUT", "signature");
  }
  const p: Record<string, Json> = { expected_hash: i.expectedHash, ...(i.unsignedReason ? { unsigned_reason: i.unsignedReason } : {}) };
  const sigHash = i.signature ? createHash("sha256").update(i.signature).digest("hex") : null;
  const out = await command<string>(db, "consent_withdrawal_sign", key, { consent_id: i.consentId, withdrawal: p, signature_sha256: sigHash }, async (c) =>
    (await c.query(`select consent_withdrawal_sign($1, $2::jsonb, $3) as r`, [i.consentId, JSON.stringify(p), i.signature ?? null])).rows[0].r);
  return { withdrawalId: out.result, replayed: out.replayed };
}

/** `minor`: under 18 today at the branch (a warning, it never holds anything); `cosmetic`: filler and toxin in the open plans; `unwritten`: withdrawn consents without their paper. */
export type VisitNotes = { rule: boolean; minor: boolean; cosmetic: string[]; unwritten: string[] };
export async function visitNotes(db: pg.ClientBase, visitId: string): Promise<VisitNotes> {
  return (await call(() => db.query(`select consent_visit_notes($1) as r`, [visitId]))).rows[0].r as VisitNotes;
}
