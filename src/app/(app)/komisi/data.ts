// Komisi data (UX-16; T-087). The database decides who reads (DEC-099): Rekap Komisi & Batch for the owner, finance and the auditor
// (masked); Aturan Komisi for the owner, finance, the manager and the auditor; nobody else. No patient names in any commission reader; loadBatchPerson names the record number.
import "server-only";
import { besideTabs } from "../../../components/shell/nav";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type BatchDetail, type BatchList, batchPerson, getBatch, getSlip, getStaffDebt, listBatches, listQuestions, listRules, performerTasks, ruleCautions, type RuleList, taxSheet } from "../../../modules/commission/commission";
import { withoutAgreement } from "../../../modules/commission/employment";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { sheetOfBatch } from "../../../modules/pay/pay";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const BATCH_READERS = new Set(["owner", "finance", "auditor"]);
export const RULE_READERS = new Set(["owner", "finance", "manager", "auditor"]);
export const PERFORMER_READERS = new Set(["manager", "finance"]); // 0255; the command also takes the cashier (attribution_correction)
export const QUESTION_READERS = new Set(["owner", "finance", "manager", "auditor"]); // MF-4 (0511)
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "not-found" };
export type Item = { id: string; name: string };

async function frame<T>(readers: Set<string> | null, fn: (db: Db) => Promise<T>): Promise<NotOk | ({ kind: "ok"; ctx: RenderedContext } & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || (readers && !readers.has(c.actingRole))) return { kind: "forbidden", role: c?.actingRole };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), ...(await fn(db)) }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_INVALID_INPUT")) return { kind: "not-found" };
    throw e;
  }
}
export const loadBatches = () => frame(BATCH_READERS, async (db) => ({ d: (await listBatches(db)) as BatchList, asked: (await listQuestions(db)).rows.filter((q) => q.state === "open").length }));
export async function loadBatch(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(BATCH_READERS, async (db) => {
    const d = (await getBatch(db, id)) as BatchDetail;
    const lines = d.preview.length > 0 ? d.preview : d.lines;
    const taken = lines.filter((l) => Number(l.recovered) > 0);
    return { d, sheet: await sheetOfBatch(db, id), debt: taken.length > 0 ? await withoutAgreement(db, taken.map((l) => l.staff_id), new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })) : null }; // question 49
  });
}
export async function loadTaxSheet(id: string) { // 0349: the proposed tax per person of an approved batch
  return frame(BATCH_READERS, async (db) => ({ t: await taxSheet(db, id) }));
}
export async function loadSlip(id: string, staff: string) { // 0278: the slip of one person of a paid batch
  if (!UUID.test(id) || !UUID.test(staff)) return { kind: "not-found" as const };
  return frame(BATCH_READERS, async (db) => ({ s: await getSlip(db, id, staff), sheet: await sheetOfBatch(db, id) })); // 0500: the one slip of the month, when it was paid with Rekap Bayaran
}
export async function loadBatchPerson(id: string, staff: string, page = 1) { // 0669: the transactions of one person in a batch (every state)
  if (!UUID.test(id) || !UUID.test(staff)) return { kind: "not-found" as const };
  return frame(BATCH_READERS, async (db) => ({ d: await batchPerson(db, id, staff, page) }));
}
export async function loadMySlip(id: string) { // the reader's own; the database refuses who earns no commission
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(null, async (db) => ({ s: await getSlip(db, id), sheet: await sheetOfBatch(db, id) }));
}
export async function loadDebt(id: string) { // 0269: what a person who left still owes
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(BATCH_READERS, async (db) => ({ d: await getStaffDebt(db, id) }));
}
// Rules with the catalog items in force (for an item-scoped rule and the simulator; the reader names them, since finance and the auditor
// do not read the catalog directly).
export const loadRules = () => frame(RULE_READERS, async (db) => {
  const d = (await listRules(db)) as RuleList;
  return { d, items: d.items as Item[], lists: await ruleCautions(db) };
});
export const loadPerformerTasks = () => frame(PERFORMER_READERS, async (db) => ({ tasks: await performerTasks(db) }));
export const loadQuestions = () => frame(QUESTION_READERS, async (db) => ({ q: await listQuestions(db) }));
// The sibling pages for the auditor, who reads both pages without Komisi in the menu; the app's tab bar shows them to everyone else.
export const siblings = (role: string, on: "rekap-komisi" | "aturan-komisi") =>
  !BATCH_READERS.has(role) || !RULE_READERS.has(role) ? [] : besideTabs(role, on, [
    { label: "Rekap & Batch", href: "/komisi", active: on === "rekap-komisi" }, { label: "Aturan Komisi", href: "/komisi/aturan", active: on === "aturan-komisi" },
  ]);
// The month (YYYY-MM, Asia/Jakarta) — the default batch period is the last closed month.
export const thisMonth = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 7);
export function lastMonth() {
  const [y, m] = thisMonth().split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
