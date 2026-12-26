// The file of a permit (0576): the Owner or Admin Pusat adds the paper when they record it, or while it waits; who checks it opens it beside Verifikasi. One file per permit,
// never changed. The file and note of an Owner who checks alone are something else (alone.ts, credential_proofs).
import { createHash } from "node:crypto";
import type pg from "pg";
import { call, command, CredentialError } from "./licences";

export async function addCredentialFile(db: pg.ClientBase, key: string, credentialId: string, i: { fileName: string; content: Buffer }) {
  const sha256 = createHash("sha256").update(i.content).digest("hex");
  const body = { file_name: i.fileName.replace(/[/\\]/g, "_").trim().slice(0, 200) || "izin", sha256 };
  await command<string>(db, "credential_file_add", key, { credential_id: credentialId, ...body }, `select credential_file_add($1, $2::jsonb, $3) as r`, [credentialId, JSON.stringify(body), i.content]);
}

/** The permits that have a file, with its name; only those the caller may read. */
export async function credentialFiles(db: pg.ClientBase, ids: readonly string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const { rows } = await call(() => db.query(`select credential_id, file_name from credential_file_list($1::uuid[])`, [[...ids]]));
  return Object.fromEntries(rows.map((r) => [r.credential_id as string, r.file_name as string]));
}

// One file; every download is in the audit log.
export async function credentialFile(db: pg.ClientBase, credentialId: string): Promise<{ fileName: string; mediaType: string; content: Buffer; sha256: string }> {
  const r = (await call(() => db.query(`select * from credential_file_content($1)`, [credentialId]))).rows[0];
  if (!r) throw new CredentialError("ERR_NOT_FOUND");
  return { fileName: r.file_name, mediaType: r.media_type, content: r.content, sha256: r.sha256 };
}
