// Piutang & Refund data (UX-14; T-078). The database decides who reads (kasir readers: owner, finance and the auditor
// tenant-wide, the auditor masked; manager and FO/cashier at their active branch). Admin pusat has no access (PR-63).
import "server-only";
import { patientMember } from "../../../modules/promo/members";
import { cache } from "react";
import type { Role } from "../../../auth/policy";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { debtText, longDay } from "../../../lib/ready-messages";
import { piutang, receivableSource, refundOptions, refundPicks, type Piutang, type RefundOptions, type RefundPick } from "../../../modules/cashier/receivables/receivables";
import { payoutOptions, refundDetail, refundList, type RefundListState, takeOffOwed } from "../../../modules/cashier/refunds/refunds";
import { messageFacts, readyFacts } from "../../../modules/privacy/contacts/contacts";
import { drawerHolds } from "../../../modules/cashier/shifts/shifts";
import { kasirQueue, type KasirQueue, kasirVisitLines } from "../../../modules/cashier/kasir/kasir";
import { patientBalance } from "../../../modules/balance/balance";
import { instalmentSchedules, type InstalmentSchedules } from "../../../modules/packages/schedules/schedules";
import { takesPaylater } from "../../../modules/cashier/kasir/methods";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { branchZones } from "../active-zone";
import { contacts } from "../jadwal/janji";
import { helpingAt } from "../kasir/drawer";
import { day } from "../kasir/labels";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const READERS = new Set(["owner", "manager", "fo_cashier", "finance", "auditor"]);
const REMINDERS = new Set(["owner", "manager", "fo_cashier"]);
/** The readers who also open a form here; an auditor only reads. */
export const ASKERS: Role[] = ["owner", "manager", "fo_cashier", "finance"];
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };
const missing = (e: unknown) => e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN");

async function frame<T>(fn: (db: Db, role: string, staffId: string) => Promise<T>): Promise<NotOk | ({ kind: "ok"; ctx: RenderedContext; role: string } & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if ((c.actingRole === "manager" || c.actingRole === "fo_cashier") && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, ...(await fn(db, c.actingRole, c.staffId)) }));
  } catch (e) {
    if (missing(e)) return { kind: "not-found" };
    throw e;
  }
}
// cached: the list and the page beside it (@daftar) ask for the same rows in one request
export const loadPiutang = cache(() => frame(async (db) => {
  const d = (await piutang(db, null)) as Piutang;
  const zone = await branchZones(db);
  return { d: { ...d, receivables: d.receivables.map((r) => ({ ...r, made: day(r.created_at, zone(r.branch_id)) })) } };
}));
/** The refunds of the branch, or of every branch or the one picked for who reads them all (AU-money-14). */
export const loadRefunds = (o: { state: RefundListState | null; page: number; cabang?: string }) => frame(async (db, role) => {
  const wide = role !== "manager" && role !== "fo_cashier";
  const branches = wide ? (await db.query<{ id: string; name: string }>(`select id, name from branches order by name, id`)).rows : [];
  const branch = branches.find((b) => b.id === o.cabang)?.id ?? null;
  return { branches, branch, l: await refundList(db, { branchId: branch, state: o.state, page: o.page }) };
});
const visitBills = async (db: Db, visit: string) => { const v = await kasirVisitLines(db, visit); return [...(v.issued ? [v.issued] : []), ...v.later]; };
export async function loadReceivable(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db, role, staffId) => {
    const d = (await piutang(db, null)) as Piutang;
    const r = d.receivables.find((x) => x.id === id);
    if (!r) throw new CommandError("ERR_NOT_FOUND");
    const collections = (await db.query(`select c.amount::bigint amount, c.method, c.received_at, rc.id receipt_id, rc.number from receivable_collections c
                                          join receipts rc on rc.tenant_id = c.tenant_id and rc.id = c.receipt_id where c.receivable_id = $1 order by c.received_at`, [id])).rows
      .map((x) => ({ amount: Number(x.amount), method: x.method as string, at: new Date(x.received_at).toISOString(), number: x.number as string, receiptId: x.receipt_id as string }));
    const source = await receivableSource(db, id);
    // UX-14 "source visit": the visit's other tagihan, through the Kasir queue of the receivable's branch (its issued tagihan stay in
    // 'open' while a remainder is owed; recently settled ones in 'recent'). invoices RLS lets only owner/finance/auditor read rows.
    // kasir_visit_lines names the visit's own bills however old they are.
    // lazy: another consultation, addition or swap bill of the visit settled more than 2 days ago is not listed; the bill the debt came from always is (`source`).
    const q = (await kasirQueue(db, r.branch_id)) as KasirQueue;
    const invoices = [...q.open, ...q.recent].filter((x) => r.visit_id !== null && x.visit_id === r.visit_id && x.state === "issued") // an imported debt has no visit
      .concat(r.visit_id === null ? [] : await visitBills(db, r.visit_id))
      .filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i && !source.bills.some((b) => b.id === x.id))
      .map((x) => ({ id: x.id, number: x.number, issued_at: x.issued_at }));
    // what Saldo can pay, for who may take the payment
    const balance = role !== "auditor" && r.state === "open" ? Number((await patientBalance(db, r.patient.id)).balance) : null;
    // PR-96 reminder schedule (reminders only, never a debt).
    const schedule = (await instalmentSchedules(db, { receivableId: id })) as InstalmentSchedules;
    const tz = (await branchZones(db))(r.branch_id);
    let reminder: { text: string; phone: string | null } | null = null;
    if (r.state === "open" && r.open > 0 && REMINDERS.has(role)) {
      const facts = await readyFacts(db, r.branch_id);
      const phone = (await contacts(db, role, [r.patient.id]))[r.patient.id]?.phone ?? null;
      const branch = (await db.query<{ name: string }>(`select name from branches where id = $1`, [r.branch_id])).rows[0]?.name ?? null;
      const active = schedule.schedules.find((x) => x.state === "active");
      const left = active ? active.rows.filter((x) => x.covered === false) : [];
      const on = left[0] ? longDay(new Date(`${left[0].due_on}T12:00:00+07:00`)) : null;
      // the agreed date covers the whole debt only when it is the last one and what the schedule still asks (a part of it may be paid) reaches what is owed
      const asks = active ? active.rows.reduce((s, x) => s + Number(x.amount), 0) - (Number(schedule.paid) - Number(active.base_paid)) : 0;
      const more = left.length > 1 || asks < r.open;
      const numbers = source.bills.map((b) => b.number).filter((n): n is string => Boolean(n));
      reminder = {
        text: debtText(facts, { name: r.patient.name, branch, booking: null }, { numbers, owed: r.open, on, more }),
        phone,
      };
    }
    const helping = r.state === "open" ? await helpingAt(db, { staffId, actingRole: role }, r.branch_id) : null;
    return { helping, r, tz, lines: r.lines, collections, source, invoices, schedule, balance, paylater: await takesPaylater(db), reminder };
  });
}
export async function loadRefund(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db, role) => {
    const f = await refundDetail(db, id);
    // the cash part (all of it on a refund from before 0249) leaves the drawer of whoever records it
    const held = f.state !== "approved" || role === "auditor" || f.by_paylater || (await drawerHolds(db, f.branch_id, f.cash ?? f.amount));
    // the heading of Bukti Pengembalian
    const branch = (await db.query<{ name: string }>(`select name from branches where id = $1`, [f.branch_id])).rows[0]?.name ?? "";
    // only the one who asked takes back a request nobody decided
    const mine = f.state === "requested" && !!f.approval_id && (await db.query(`select 1 from approvals where id = $1 and state = 'pending' and requested_by = app_staff_id()`, [f.approval_id])).rowCount === 1;
    return { f, held, mine, branch, clinic: (await messageFacts(db, f.branch_id)).clinic };
  });
}
/** Cairkan Saldo of a patient (P02): the balance, what came in cash, the requests still open. */
export async function loadPayout(patient: string) {
  if (!UUID.test(patient)) return { kind: "not-found" as const };
  return frame(async (db) => ({ o: await payoutOptions(db, patient), approver: await cashApprover(db),
    member: (await patientMember(db, patient)).periods.find((x) => x.state === "now") ?? null /* MF-5: a payout ends it */ }));
}
/** Batalkan Item of an issued bill (P05): its lines with what may be taken off, and what is still owed. */
export async function loadTakeOff(invoice: string) {
  if (!UUID.test(invoice)) return { kind: "not-found" as const };
  return frame(async (db) => {
    const opts = await refundOptions(db, invoice);
    return { opts, owed: await takeOffOwed(db, opts), approver: await cashApprover(db) };
  });
}
// Who approves a cash refund here (SET-11): the owner, or the owner or a manager.
async function cashApprover(db: Db) {
  const v = (await db.query(`select setting_value_at('SET-11', null, clock_timestamp()) #>> '{}' as s`)).rows[0];
  return v?.s === "owner_manager" ? "Owner atau Manajer" : "Owner";
}
export async function loadRefundOptions(invoice: string | undefined) {
  return frame(async (db) => {
    const approver = await cashApprover(db);
    if (invoice && UUID.test(invoice)) return { opts: (await refundOptions(db, invoice)) as RefundOptions, picks: [] as RefundPick[], cashApprover: approver };
    // The branch's issued, paid patient invoices with refundable room, newest first (the picker).
    return { opts: null as RefundOptions | null, picks: await refundPicks(db), cashApprover: approver };
  });
}
