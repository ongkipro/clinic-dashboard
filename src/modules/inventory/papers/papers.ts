// The papers of a disposal (STOCK-18; migration 0217): that labels and packaging were destroyed, the licensed waste handler and its hand-over
// note, and the printable report. A correction is a new entry; the newest one shows.
import type pg from "pg";
import { command, type DisposalLevel, read } from "../stock";

export type DisposalPapers = { packagingDestroyed: boolean; handlerName: string | null; handoverNo: string | null };
export async function saveDisposalPapers(db: pg.ClientBase, key: string, disposalId: string, p: DisposalPapers) {
  const out = await command<string>(db, "stock_disposal_paper_save", key, { disposal_id: disposalId, packaging: p.packagingDestroyed, handler: p.handlerName, note_no: p.handoverNo },
    `select stock_disposal_paper_save($1, $2, $3, $4) as r`, [disposalId, p.packagingDestroyed, p.handlerName, p.handoverNo]);
  return { paperId: out.result, replayed: out.replayed };
}

/** P15 (0330): to whom it was reported. The app sends nothing itself. */
export async function saveDisposalNotice(db: pg.ClientBase, key: string, disposalId: string, n: { to: string; on: string; number: string | null }) {
  const out = await command<string>(db, "stock_disposal_notice_save", key, { disposal_id: disposalId, to: n.to, on: n.on, number: n.number },
    `select stock_disposal_notice_save($1, $2, $3, $4, $5) as r`, [key, disposalId, n.to, n.on, n.number]);
  return { id: out.result, replayed: out.replayed };
}

export type DisposalReport = {
  id: string; state: "posted" | "pending_approval" | "rejected" | "cancelled"; level: DisposalLevel; cause: string; reason: string; quantity: number; value: number; vial: boolean;
  requested_at: string; closed_at: string | null; can_write: boolean; clinic: string; branch: string; name: string; unit: string; registration_no: string | null; batch_no: string; expiry: string;
  requested_by: string | null; witness: string | null; approved_by: string | null; approved_at: string | null;
  notice: { reported_to: string; reported_on: string; report_no: string | null } | null;
  papers: { packaging_destroyed: boolean; handler_name: string | null; handover_no: string | null; at: string } | null;
};
export const disposalReport = (db: pg.ClientBase, disposalId: string) => read<DisposalReport>(db, `select stock_disposal_report($1) as r`, [disposalId]);
