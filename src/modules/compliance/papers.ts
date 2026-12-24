// Dated papers per branch (N07, owner answer Q22; migration 0213): the standard certificate, the accreditation, the medical waste contract and
// the report of a change of doctor or responsible person, each with its file and the date printed on it. A reminder, never a lock: no gate
// reads these rows. Owner and Admin Pusat record; they, the Auditor and the facility head of the branch read. A correction or a renewal is a
// new record; the newest of a branch and kind is the current one, for the open kinds (0387: SOP, contract, other) the newest of a name. A contract of staff
// (private) is read by Owner and Admin Pusat only. runPaperReminders is the daily scan (60, 30 and 7 days before);
// runPracticeScan notices a doctor who starts or stops at a branch and a new responsible person, which has to be reported (openChanges until a report paper is stored).
import { createHash } from "node:crypto";
import type pg from "pg";
import { CommandError, runCommand } from "../../lib/command";
import { countEachTenant } from "../../lib/each-tenant";
import { type PaperKind } from "./paper-kinds";
import { refusals } from "../refusals";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_INVALID_FILE", "ERR_TENANT_SUSPENDED"]);

export class PaperError extends CommandError {}
const { call } = refusals(PaperError, KNOWN);

export type PaperInput = {
  kind: PaperKind; number?: string | null; issuer: string; documentDate: string; validUntil?: string | null; note?: string | null; fileName: string; content: Buffer;
  title?: string | null; private?: boolean; // the open kinds: their name; private: a contract only Owner and Admin Pusat read
};

export async function recordPaper(db: pg.ClientBase, key: string, branchId: string, i: PaperInput): Promise<{ paperId: string; replayed: boolean }> {
  const body = {
    kind: i.kind, number: i.number?.trim() || null, issuer: i.issuer.trim(), document_date: i.documentDate, valid_until: i.validUntil || null, note: i.note?.trim() || null, ...(i.title?.trim() ? { title: i.title.trim() } : {}), ...(i.private ? { private: true } : {}),
    file_name: i.fileName.replace(/[/\\]/g, "_").trim().slice(0, 200) || "dokumen", sha256: createHash("sha256").update(i.content).digest("hex"),
  };
  const out = await call(() => runCommand<string>(db, { command: "branch_paper_record", key, body: { branch_id: branchId, ...body } }, async (c) =>
    (await c.query(`select branch_paper_record($1, $2::jsonb, $3) as r`, [branchId, JSON.stringify(body), i.content])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { paperId: out.result, replayed: out.replayed };
}

export type BranchPaper = {
  id: string; branchId: string; kind: PaperKind; number: string | null; issuer: string; documentDate: string; validUntil: string | null; note: string | null;
  fileName: string; recordedBy: string; recordedAt: Date; current: boolean;
  title: string | null; private: boolean;
  daysLeft: number | null; // to validUntil in the branch's own date; negative once it has passed
};

// The papers the caller may read (branch_paper_list decides), newest first, without the file bytes.
export async function listPapers(db: pg.ClientBase): Promise<BranchPaper[]> {
  const { rows } = await call(() => db.query(`select l.*, l.document_date::text as dd, l.valid_until::text as vu from branch_paper_list() l`));
  return rows.map((r) => ({
    id: r.id, branchId: r.branch_id, kind: r.kind, number: r.number, issuer: r.issuer, documentDate: r.dd, validUntil: r.vu, note: r.note, fileName: r.file_name,
    recordedBy: r.recorded_name, recordedAt: r.recorded_at, current: r.is_current, daysLeft: r.days_left, title: r.title, private: r.private,
  }));
}

// One file, audited in the database.
export async function paperFile(db: pg.ClientBase, paperId: string): Promise<{ fileName: string; mediaType: string; content: Buffer; sha256: string }> {
  const r = (await call(() => db.query(`select * from branch_paper_content($1)`, [paperId]))).rows[0];
  if (!r) throw new PaperError("ERR_NOT_FOUND");
  return { fileName: r.file_name, mediaType: r.media_type, content: r.content, sha256: r.sha256 };
}

// The daily scan on an unbound worker connection; `today` (YYYY-MM-DD) overrides each branch's date (tests, catch-up).
export async function runPaperReminders(worker: pg.Pool | pg.ClientBase, today?: string): Promise<number> {
  return countEachTenant(worker, "compliance.papers", `select branch_paper_scan_tenant($1, $2::date) as n`, today ?? null);
}

export type PracticeChange = { id: string; branchId: string; name: string; part: "doctor" | "responsible"; change: "start" | "stop"; on: string };
// The changes of the branches the caller may read that no report paper of the branch is newer than (0387).
export async function openChanges(db: pg.ClientBase): Promise<PracticeChange[]> {
  const { rows } = await call(() => db.query(`select * from branch_practice_open()`));
  return rows.map((r) => ({ id: r.id, branchId: r.branch_id, name: r.staff_name, part: r.part, change: r.change, on: r.noticed_on }));
}

// The daily comparison of who practises where; the number of branches told about.
export async function runPracticeScan(worker: pg.Pool | pg.ClientBase): Promise<number> {
  return countEachTenant(worker, "compliance.practice", `select branch_practice_scan_tenant($1) as n`, undefined);
}
