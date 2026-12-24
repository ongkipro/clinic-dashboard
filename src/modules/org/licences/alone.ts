// The only Owner checks the permit of the facility head themselves (N07; owner answer; migration 0213). IAM-4 keeps the holder, the recorder
// and the inviter from verifying; in a clinic with one Owner that leaves nobody for the facility head's own STR and SIP. credential_verify_alone
// allows it only then, stores the permit file and a note, marks the credential (self_checked) and writes the audit reason
// credential_verified_alone. Another facility head of the branch or another Owner who can check it closes this path again.
import { createHash } from "node:crypto";
import type pg from "pg";
import { call, command, CredentialError } from "./licences";

export async function verifyCredentialAlone(db: pg.ClientBase, key: string, credentialId: string, i: { fileName: string; content: Buffer; note: string }) {
  const sha256 = createHash("sha256").update(i.content).digest("hex");
  const body = { file_name: i.fileName.replace(/[/\\]/g, "_").trim().slice(0, 200) || "izin", note: i.note.trim(), sha256 };
  const out = await command<string>(db, "credential_verify_alone", key, { credential_id: credentialId, ...body },
    `select credential_verify_alone($1, $2::jsonb, $3) as r`, [credentialId, JSON.stringify(body), i.content]);
  return { proofId: out.result, replayed: out.replayed };
}

export type CredentialProof = { credentialId: string; fileName: string; note: string; at: Date };
export async function credentialProofs(db: pg.ClientBase, ids: readonly string[]): Promise<CredentialProof[]> {
  if (ids.length === 0) return [];
  const { rows } = await call(() => db.query(`select * from credential_proof_list($1::uuid[])`, [[...ids]]));
  return rows.map((r) => ({ credentialId: r.credential_id, fileName: r.file_name, note: r.note, at: r.uploaded_at }));
}

// One file, for whoever may read the credential; every download is in the audit log.
export async function credentialProofFile(db: pg.ClientBase, credentialId: string): Promise<{ fileName: string; mediaType: string; content: Buffer; sha256: string }> {
  const r = (await call(() => db.query(`select * from credential_proof_content($1)`, [credentialId]))).rows[0];
  if (!r) throw new CredentialError("ERR_NOT_FOUND");
  return { fileName: r.file_name, mediaType: r.media_type, content: r.content, sha256: r.sha256 };
}
