// Kasir data (UX-12; T-072). The database decides what each role reads: the cashier roles at their active branch, owner,
// finance and auditor tenant-wide (a branch picked with ?cabang=, else the header's, else the first by name); the auditor reads masked.
import "server-only";
import { waitingPickups } from "../../../modules/pharmacy/pickups";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { kasirAdditionQueue, visitAdditions, type AdditionQueueRow, type VisitAdditions } from "../../../modules/cashier/additions/additions";
import { touchUpOptions, type TouchUpOption } from "../../../modules/cashier/discounts/free-work";
import { type DiscountReason, REASON_LABEL } from "../../../modules/cashier/discounts/reasons";
import { listControls, type Control, type WaiverComplaint } from "../../../modules/cashier/consultation/consultation";
import {
  getReceipt, kasirBranchStaff, kasirCounterItems, kasirInvoice, kasirQueue, kasirSaleAttribution, kasirVisitLines, type BranchStaff, type CounterItem, type KasirInvoice,
  type KasirQueue, type Receipt, type SaleAttribution, type VisitLines,
} from "../../../modules/cashier/kasir/kasir";
import { refundOptions } from "../../../modules/cashier/receivables/receivables";
import { formerPrices } from "../../../modules/cashier/kasir/listed-price";
import { promoBillTerms, promoOffers } from "../../../modules/promo/offers";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { cosmeticList } from "../../../modules/pharmacy/cosmetics";
import { billPrint } from "./bill-print";
import { COUNTER, PAYERS, READERS, rp } from "./labels";
import { patientPackages } from "../../../modules/packages/packages";
import { packageServices } from "../../../modules/packages/contents";
import { packageUses, type PackageUse } from "./package-use";
import { packageSale, saleVisitNext, visitNext } from "./visit-next";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };
type Base = { ctx: RenderedContext; role: string; branches: { id: string; name: string }[] };
const missing = (e: unknown) => e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN");

export async function frame<T>(fn: (db: Db, role: string, active: string | null, staffId: string) => Promise<T>): Promise<NotOk | ({ kind: "ok" } & Base & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if ((c.actingRole === "manager" || c.actingRole === "fo_cashier") && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const branches = (await db.query(`select id, name from branches order by name, id`)).rows as { id: string; name: string }[];
      return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, branches, ...(await fn(db, c.actingRole, c.activeBranchId ?? null, c.staffId)) };
    });
  } catch (e) {
    if (missing(e)) return { kind: "not-found" };
    throw e;
  }
}
// ?cabang= first, then the branch of the header; with neither the reader takes the first by name.
const pick = (cabang: string | undefined, active: string | null) => (cabang && UUID.test(cabang) ? cabang : active);
// E1-08: a consultation row owing the fee may be exempted by a free control of the patient still valid, or by an unused kontrol_gratis
// complaint (control_list, Kasir readers; 0162 'complaints').
export type FreeControl = Pick<Control, "id" | "item" | "control_date" | "valid_until">;
export const loadQueue = (cabang?: string) => frame(async (db, role, active) => {
  const q = { products: [], ...((await kasirQueue(db, pick(cabang, active))) as Partial<KasirQueue>) } as KasirQueue; // products: 0232 (a database without it has none)
  const controls: Record<string, FreeControl[]> = {};
  const complaints: Record<string, WaiverComplaint[]> = {};
  for (const r of (q.consultation_due ?? []).slice(0, 20)) {
    if (!r.patient) continue;
    const list = await listControls(db, r.patient.id);
    controls[r.visit_id] = list.controls.filter((c) => c.state === "scheduled").map(({ id, item, control_date, valid_until }) => ({ id, item, control_date, valid_until }));
    complaints[r.visit_id] = list.complaints ?? [];
  }
  const additions = (await kasirAdditionQueue(db, q.branch.id)) as AdditionQueueRow[];
  return { q, controls, complaints, additions, pickups: (await pickups(db, role, q.branch.id)).length };
});
// P09: the old prices of a printed list; before 0284 there are none
type Reader = Parameters<typeof waitingPickups>[0];
const listedReady = async (db: Reader) => Boolean((await db.query<{ t: string | null }>(`select to_regclass('public.line_listed_prices') as t`)).rows[0].t);
const former = async (db: Reader, branch: string, items: string[]) => (items.length && (await listedReady(db)) ? formerPrices(db, branch, [...new Set(items)].slice(0, 200)) : {});
export async function loadInvoice(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db, role, active) => {
    const inv = (await kasirInvoice(db, id)) as KasirInvoice;
    // P3B (0328): paid cosmetics on this bill that the front office itself may hand over now
    const waits = role === "fo_cashier" && active && inv.outstanding === 0 ? inv.lines.flatMap((l) => (l.dispensing && ["queued", "prepared"].includes(l.dispensing.state) ? [l.dispensing.id] : [])) : [];
    const atDesk = waits.length > 0 ? (await cosmeticList(db)).waiting.filter((w) => waits.includes(w.id)).map((w) => ({ id: w.id, name: w.item.name })) : [];
    // Who decides a void here (SET-43 "void"): a manager on the issue day then the owner, or always the owner (kasir_manager_may_void).
    const v = (await db.query(`select setting_value_at('SET-43', null, clock_timestamp()) ->> 'void' as s`)).rows[0];
    // E1-17: the sale attribution and the BCs of the tagihan's branch (a non-counter, issued tagihan only).
    const attribution = inv.state === "issued" && !inv.counter ? ((await kasirSaleAttribution(db, inv.id)) as SaleAttribution) : null;
    const staff = attribution ? ((await kasirBranchStaff(db, inv.branch.id)) as BranchStaff) : null;
    // One path (N01): the visit's next step once this bill has nothing left to pay.
    const next = inv.visit_id && inv.state === "issued" && inv.outstanding === 0 ? await visitNext(db, role, inv.visit_id, inv.branch.id) : null;
    // A package bill has no visit of its own: when its patient is here now, the cashier goes on with that visit (reserve the session, bill the rest).
    const onSale = !inv.visit_id && !inv.counter && inv.patient && inv.state === "issued" && inv.outstanding < inv.total ? await saleVisitNext(db, role, inv.patient.id, inv.branch.id) : null;
    // P03: what the pharmacist cancelled after it came on this bill, while the bill still asks money for it.
    const fully = inv.state === "issued" && inv.outstanding === 0;
    // Paid in full: the money goes back by Ajukan Refund, until it is asked for (`room` is what is left of the payment). A bill without a visit
    // (counter, repeat) knows it from its own lines.
    const gone = !fully ? [] : inv.visit_id ? (((await kasirVisitLines(db, inv.visit_id)) as Partial<VisitLines>).stopped ?? []).filter((x) => x.invoice_id === inv.id && x.paid > 0).map((x) => x.name)
      : inv.lines.filter((l) => l.dispensing?.state === "cancelled").map((l) => l.name);
    const back = gone.length === 0 ? [] : (await refundOptions(db, inv.id)).lines.filter((l) => l.room > 0 && gone.includes(l.name)).map((l) => ({ id: l.id, name: l.name, room: l.room }));
    const stopped = inv.visit_id && inv.state === "issued" && inv.outstanding > 0
      ? (((await kasirVisitLines(db, inv.visit_id)) as Partial<VisitLines>).stopped ?? []).filter((x) => x.invoice_id === inv.id) : [];
    // 0249: what was taken off this bill after it was issued, per line; money of an item that was taken off is no payment of this bill any more.
    const taken = Object.fromEntries((await db.query(
      `select invoice_line_id id, sum(quantity)::int q, sum(cancelled_amount)::bigint c, sum(moved_amount)::bigint m from invoice_line_take_offs where invoice_id = $1 group by 1`, [inv.id])).rows
      .map((x) => [x.id as string, { quantity: Number(x.q), cancelled: Number(x.c), moved: Number(x.m) }]));
    // P06: why a line was discounted by hand
    const why = Object.fromEntries((await db.query(`select invoice_line_id id, reason, note, waives_fee fee from line_discount_reasons where invoice_line_id = any($1::uuid[])`, [inv.lines.map((l) => l.id)])).rows
      .map((x) => [x.id as string, [REASON_LABEL[x.reason as DiscountReason], x.note, x.fee && "Biaya konsultasi ikut gratis"].filter(Boolean).join(" · ")]));
    // P09: a line at the old price of a printed list, with the price it would have had
    const listed = Object.fromEntries((!(await listedReady(db)) ? [] : (await db.query(`select invoice_line_id id, system_price, note from line_listed_prices where invoice_line_id = any($1::uuid[])`, [inv.lines.map((l) => l.id)])).rows)
      .map((x) => [x.id as string, `Harga lama di daftar, bukan ${rp(Number(x.system_price))} · ${x.note as string}`]));
    // the refunds asked for on this bill, a refused one not
    const refunds = (await db.query<{ id: string; state: string; amount: number }>(`select id, state, amount::float8 as amount from refunds where invoice_id = $1 and state <> 'failed' order by requested_at`, [inv.id])).rows;
    // SET-9: what the first payment of a package has to be at least; nothing once something was paid
    const minDp = !inv.visit_id && !inv.counter && inv.state === "issued" && inv.outstanding === inv.total
      ? Number((await db.query(`select min_dp from packages where invoice_id = $1 and state = 'active'`, [inv.id])).rows[0]?.min_dp ?? 0) : 0;
    const due = inv.state === "issued" && inv.outstanding > 0 && inv.lines.some((l) => l.promo_code) ? await promoBillTerms(db, inv.id) : [];
    return { inv, why, listed, due, minDp, voidOwnerOnly: v?.s === "owner", attribution, bcs: staff?.bcs ?? [], next, onSale, stopped, back, taken, refunds, atDesk };
  });
}
export async function loadBillPrint(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame((db, _role, _active, staffId) => billPrint(db, id, staffId));
}
export async function loadVisit(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db, role) => {
    const v = { later: [], products: [], rebill: [], stopped: [], ...((await kasirVisitLines(db, id)) as Partial<VisitLines>) } as VisitLines; // the lists of 0232
    // The visit's issued tagihan, if any (the server refuses a second ordinary one: visit_already_invoiced), comes with its lines (0224); the
    // arrival time from the Kasir queue of the visit's branch.
    const q = (await kasirQueue(db, v.branch_id)) as KasirQueue;
    const issued = v.issued ?? null;
    const arrived = q.ready.find((x) => x.visit_id === v.visit_id)?.checked_in_at ?? null;
    // E1-05: the visit's approved Tindakan Tambahan (addition_visit_list) and the collectors a release may name.
    const additions = (await visitAdditions(db, v.visit_id)) as VisitAdditions;
    const staff = additions.additions.some((x) => !x.release && !x.invoice_line_id) ? ((await kasirBranchStaff(db, v.branch_id)) as BranchStaff) : null;
    // N01: a reserved package session pays every chosen item, so there is no bill and the page leads on to the visit's next step.
    const left = v.lines.filter((l) => !l.dropped); // 0232, 0248: a product not taken, or a treatment the patient refuses, leaves nothing to bill
    const covered = !issued && v.lines.length > 0 && left.every((l) => l.session || l.free);
    // P06: what a touch-up on this bill may repeat; only a role that bills reads it.
    const touchUps: TouchUpOption[] = v.patient && !v.closed && PAYERS.has(role) ? await touchUpOptions(db, v.patient.id) : [];
    const old = !v.closed && PAYERS.has(role) ? await former(db, v.branch_id, [...v.lines, ...v.products, ...v.rebill, ...additions.additions].map((x) => x.item_id)) : {};
    const packages = v.closed ? [] : (q.packages ?? []).filter((x) => x.visit_id === v.visit_id); // N01: chosen, not sold yet
    const offers = !v.closed && PAYERS.has(role) ? await promoOffers(db, v.branch_id, v.patient?.id ?? null) : [];
    // what is about to be billed and stands in a package of the patient, or in one chosen and not sold yet
    const open = v.closed || !v.patient || !PAYERS.has(role) ? [] : [...(issued ? [] : v.lines.filter((l) => l.kind === "service" && !l.billed && !l.session && !l.free && !l.dropped)),
      ...additions.additions.filter((a) => !a.invoice_line_id && !a.session && !a.free)].map((l) => ({ item_id: l.item_id, name: l.name }));
    let uses: PackageUse[] = [];
    if (open.length > 0) {
      const holds = await packageServices(db, packages.map((x) => x.item_id));
      uses = packageUses(v.visit_id, open, await patientPackages(db, v.patient!.id), packages.filter((x) => x.patient).map((x) => ({ name: x.name ?? "Paket", services: holds[x.item_id] ?? [], href: packageSale(x) })));
    }
    return { v, uses, issued, arrived, packages, offers, touchUps, former: old, additions: additions.additions, collectors: staff?.collectors ?? [], covered, next: covered ? await visitNext(db, role, v.visit_id, v.branch_id) : null };
  });
}
// P17: before 0253 there are none; the auditor may not read them
const pickups = async (db: Parameters<typeof waitingPickups>[0], role: string, branch: string) =>
  COUNTER.has(role) && (await db.query<{ t: string | null }>(`select to_regclass('public.prescription_pickups') as t`)).rows[0].t ? waitingPickups(db, branch) : [];
export const loadCounter = (cabang: string | undefined, query: string | undefined) => frame(async (db, role, active) => {
  const q = (await kasirQueue(db, pick(cabang, active))) as KasirQueue;
  const items = (await kasirCounterItems(db, q.branch.id, query?.slice(0, 80) || null)) as CounterItem[];
  return { branch: q.branch, items, offers: COUNTER.has(role) ? await promoOffers(db, q.branch.id) : [], former: await former(db, q.branch.id, items.map((x) => x.item_id)), pickups: await pickups(db, role, q.branch.id) };
});
export async function loadReceipt(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db, role) => {
    const r = (await getReceipt(db, id)) as Receipt;
    const inv = r.invoice_id ? ((await kasirInvoice(db, r.invoice_id)) as KasirInvoice) : null;
    // One path (N01): what is still owed, else the visit's next step; a sale without a visit offers the next booking of its patient.
    const next = inv?.visit_id && inv.state === "issued" && inv.outstanding === 0 ? await visitNext(db, role, inv.visit_id, inv.branch.id) : null;
    return { r, owes: inv?.state === "issued" ? inv.outstanding : 0, next };
  });
}
