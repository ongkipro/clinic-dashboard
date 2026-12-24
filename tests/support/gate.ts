// Opens a feature gate of a test clinic the way the app does it: one person files the expert's paper, another approves it. Synthetic papers only.
import type pg from "pg";
import { decideEvidence, uploadEvidence } from "../../src/modules/compliance/compliance";

type As<P> = <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => Promise<R>;
export async function signGate<P>(as: As<P>, obligation: string, files: P, decides: P, documentDate = "2026-11-26") {
  const { fileId } = await as(files, (db) => uploadEvidence(db, { obligationKey: obligation as never, fileName: `${obligation}.pdf`, content: Buffer.from(`%PDF-1.7\n${obligation} sintetis\n%%EOF\n`),
    expertName: "Ahli Sintetis", documentDate }));
  await as(decides, async (db) => decideEvidence(db, (await db.query(`select item_id from evidence_files where id = $1`, [fileId])).rows[0].item_id as string, fileId, "approved"));
  return fileId;
}
