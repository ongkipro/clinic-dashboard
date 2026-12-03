// Kasir data (UX-12; T-072). The database decides what each role reads: the cashier roles at their active branch, owner,
// finance and auditor tenant-wide (a branch picked with ?cabang=, else the first by name); the auditor reads masked.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { kasirAdditionQueue, visitAdditions, type AdditionQueueRow, type VisitAdditions } from "../../../modules/cashier/additions/additions";
import { listControls, type Control, type WaiverComplaint } from "../../../modules/cashier/consultation/consultation";
import {
  getReceipt, kasirBranchStaff, kasirCounterItems, kasirInvoice, kasirQueue, kasirSaleAttribution, kasirVisitLines, type BranchStaff, type CounterItem, type KasirInvoice,
  type KasirQueue, type Receipt, type SaleAttribution, type VisitLines,
} from "../../../modules/cashier/kasir/kasir";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { READERS } from "./labels";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden" } | { kind: "no-branch" } | { kind: "not-found" };
type Base = { ctx: RenderedContext; role: string; branches: { id: string; name: string }[] };
const missing = (e: unknown) => e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN");

async function frame<T>(fn: (db: Db, role: string) => Promise<T>): Promise<NotOk | ({ kind: "ok" } & Base & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden" };
  if ((c.actingRole === "manager" || c.actingRole === "fo_cashier") && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const branches = (await db.query(`select id, name from branches order by name, id`)).rows as { id: string; name: string }[];
      return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, branches, ...(await fn(db, c.actingRole)) };
    });
  } catch (e) {
    if (missing(e)) return { kind: "not-found" };
    throw e;
  }
}
const pick = (cabang: string | undefined) => (cabang && UUID.test(cabang) ? cabang : null);
// E1-08: a consultation row owing the fee may be exempted by a free control of the patient still valid, or by an unused kontrol_gratis
// complaint (control_list, Kasir readers; 0162 'complaints').
export type FreeControl = Pick<Control, "id" | "item" | "control_date" | "valid_until">;
export const loadQueue = (cabang?: string) => frame(async (db) => {
  const q = (await kasirQueue(db, pick(cabang))) as KasirQueue;
  const controls: Record<string, FreeControl[]> = {};
  const complaints: Record<string, WaiverComplaint[]> = {};
  for (const r of (q.consultation_due ?? []).slice(0, 20)) {
    if (!r.patient) continue;
    const list = await listControls(db, r.patient.id);
    controls[r.visit_id] = list.controls.filter((c) => c.state === "scheduled").map(({ id, item, control_date, valid_until }) => ({ id, item, control_date, valid_until }));
    complaints[r.visit_id] = list.complaints ?? [];
  }
  const additions = (await kasirAdditionQueue(db, q.branch.id)) as AdditionQueueRow[];
  return { q, controls, complaints, additions };
});
export async function loadInvoice(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db) => {
    const inv = (await kasirInvoice(db, id)) as KasirInvoice;
    // Who decides a void here (SET-43 "void"): a manager on the issue day then the owner, or always the owner (kasir_manager_may_void).
    const v = (await db.query(`select setting_value_at('SET-43', null, clock_timestamp()) ->> 'void' as s`)).rows[0];
    // E1-17: the sale attribution and the BCs of the tagihan's branch (a non-counter, issued tagihan only).
    const attribution = inv.state === "issued" && !inv.counter ? ((await kasirSaleAttribution(db, inv.id)) as SaleAttribution) : null;
    const staff = attribution ? ((await kasirBranchStaff(db, inv.branch.id)) as BranchStaff) : null;
    return { inv, voidOwnerOnly: v?.s === "owner", attribution, bcs: staff?.bcs ?? [] };
  });
}
export async function loadVisit(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db) => {
    const v = (await kasirVisitLines(db, id)) as VisitLines;
    // The visit's issued tagihan, if any (the server refuses a second ordinary one: visit_already_invoiced), and its arrival time — read through
    // the Kasir queue of the visit's branch (kasir_queue: open and recent lists), so no new reader.
    // lazy: a paid tagihan issued more than 2 days ago is outside 'recent' and is not found here (the server still refuses on submit);
    // a reader of the visit's invoices would close that gap.
    const q = (await kasirQueue(db, v.branch_id)) as KasirQueue;
    const issued = [...q.open, ...q.recent].find((x) => x.visit_id === v.visit_id && x.state === "issued") ?? null;
    const arrived = q.ready.find((x) => x.visit_id === v.visit_id)?.checked_in_at ?? null;
    // E1-05: the visit's approved Tindakan Tambahan (addition_visit_list) and the collectors a release may name.
    const additions = (await visitAdditions(db, v.visit_id)) as VisitAdditions;
    const staff = additions.additions.some((x) => !x.release && !x.invoice_line_id) ? ((await kasirBranchStaff(db, v.branch_id)) as BranchStaff) : null;
    return { v, issued, arrived, additions: additions.additions, collectors: staff?.collectors ?? [] };
  });
}
export const loadCounter = (cabang: string | undefined, query: string | undefined) => frame(async (db) => {
  const q = (await kasirQueue(db, pick(cabang))) as KasirQueue;
  return { branch: q.branch, items: (await kasirCounterItems(db, q.branch.id, query?.slice(0, 80) || null)) as CounterItem[] };
});
export async function loadReceipt(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db) => ({ r: (await getReceipt(db, id)) as Receipt }));
}
