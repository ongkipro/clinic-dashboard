// The copy of a record as a task (CLINICAL-39, migration 0228): the privacy officer passes a verified access request to one branch, a doctor there
// (after 48 hours the facility head) checks patient and completeness, then the officer records the hand-over. The officer sees no record.
import type pg from "pg";
import { CommandError, type ErrorCode, runCommand } from "../../lib/command";
import { type CopyData, copyLines, noteCopyFile } from "../clinical/records/records";
import { renderPdf } from "../clinical/records/pdf";
import { PrivacyError } from "./privacy";

const CODE = /^(ERR_[A-Z_]+):\s*(.*)$/;
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CommandError) throw e;
    const m = CODE.exec((e as { message?: string }).message ?? "");
    if (m) throw new PrivacyError(m[1] as ErrorCode, m[2]);
    throw e;
  }
}

export type CopyTaskFor = {
  branches: { id: string; name: string }[];
  old_copies: string[]; // made before 0239: may be handed over without a checked task
  task: { id: string; branch_id: string; branch_name: string; sent_at: string; approved_at: string | null; approved_by: string | null; copy_request_id: string | null;
    file_known?: boolean; // the app noted the fingerprint of the checked file (0355): nobody picks a file at the hand-over
    again: boolean } | null; // the checked copy is not complete any more and was not handed over (0319)
  ready?: { ready_on: string; branch_name: string; set_at: string } | null; // "Salinan siap tanggal", the last one set (0343)
};
export type CopyTask = {
  id: string; patient_id: string; patient_name: string; mrn: string; sent_at: string; due_at: string; approved_at: string | null; approved_by: string | null;
  // all_branches, consented_on, left_out (signed records elsewhere that are not in the copy): 0248
  copy: { id: string; at: string; by: string; records: number; outdated: boolean; all_branches?: boolean | null; consented_on?: string | null; left_out?: boolean } | null; may_approve: boolean;
};

export const copyTaskFor = (db: pg.ClientBase, request: string) =>
  call(async () => (await db.query(`select record_copy_task_for($1) as r`, [request])).rows[0].r as CopyTaskFor);
/** Who hands the checked copy to the patient (0590): the holders of the duty "Pelindungan data", else the owner. */
export const dataOfficers = (db: pg.ClientBase) => call(async () => (await db.query<{ r: string[] }>(`select data_officer_names() as r`)).rows[0].r);
export const copyTasks = (db: pg.ClientBase) => call(async () => (await db.query(`select record_copy_task_list() as r`)).rows[0].r as CopyTask[]);

async function command(db: pg.ClientBase, name: string, key: string, a: string, b: string, sql: string): Promise<string> {
  const out = await call(() => runCommand<string>(db, { command: name, key, body: { a, b } }, async (c) => (await c.query(sql, [a, b])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return out.result;
}
// The copy of a task for whoever checks it: the same file again, audited, no newer copy (record_copy_data decides branch, role and whether it is still complete).
export const openTaskCopy = (db: pg.ClientBase, copy: string) =>
  call(async () => noteCopyFile(db, copy, renderPdf(copyLines((await db.query(`select record_copy_data($1) as r`, [copy])).rows[0].r as CopyData))));

export const sendCopyTask = (db: pg.ClientBase, key: string, request: string, branch: string) =>
  command(db, "privacy.copy_task_send", key, request, branch, `select record_copy_task_send($1, $2) as r`);
export const approveCopyTask = (db: pg.ClientBase, key: string, task: string, copy: string) =>
  command(db, "clinical.copy_task_approve", key, task, copy, `select record_copy_task_approve($1, $2) as r`);
// The day the copy can be collected and where: only for the reply to the requester; setting it again replaces what the reply says.
export const setCopyReady = async (db: pg.ClientBase, key: string, request: string, branch: string, on: string): Promise<string> => {
  const out = await call(() => runCommand<string>(db, { command: "privacy.copy_ready_set", key, body: { request, branch, on } }, async (c) => (await c.query(`select record_copy_ready_set($1, $2, $3::date) as r`, [request, branch, on])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return out.result;
};
export const moveCopyTask = (db: pg.ClientBase, key: string, request: string, branch: string) =>
  command(db, "privacy.copy_task_move", key, request, branch, `select record_copy_task_move($1, $2) as r`);
