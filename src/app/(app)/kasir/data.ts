// Kasir data (UX-12; T-072). The database decides what each role reads: the cashier roles at their active branch, owner,
// finance and auditor tenant-wide (a branch picked with ?cabang=, else the header's, else the first by name); the auditor reads masked.
import { requestBills, requestSale } from "../../../modules/crm/patient-page/links";
import { madeChoice } from "../../../modules/pharmacy/choices";
import "server-only";
import { waitingPickups } from "../../../modules/pharmacy/pickups";
import { type FreeStock, freeStock, shortOf, stockWaits } from "../../../modules/inventory/free";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { kasirAdditionQueue, visitAdditions, type AdditionQueueRow, type VisitAdditions } from "../../../modules/cashier/additions/additions";
import { touchUpOptions, type TouchUpOption } from "../../../modules/cashier/discounts/free-work";
import { type DiscountReason, REASON_LABEL } from "../../../modules/cashier/discounts/reasons";
import { controlsByPatient, type Control, type WaiverComplaint } from "../../../modules/cashier/consultation/consultation";
import {
  getReceipt, kasirBranchStaff, kasirCounterItems, kasirInvoice, kasirQueue, kasirSaleAttribution, kasirVisitLines, openBills, payableNow, type BranchStaff, type CounterItem, type KasirInvoice,
  type KasirQueue, type OpenBills, type Receipt, type SaleAttribution, type VisitLines,
} from "../../../modules/cashier/kasir/kasir";
import { refundOptions } from "../../../modules/cashier/receivables/receivables";
import { refundsToPay } from "../../../modules/cashier/refunds/refunds";
import { unreadNotes } from "../../../modules/cashier/shifts/recap";
import { formerPrices } from "../../../modules/cashier/kasir/listed-price";
import { promoBill, promoOffers } from "../../../modules/promo/offers";
import { voucherPlatforms } from "../../../modules/promo/platforms";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { itemPhotos } from "../../../modules/org/photos/photos";
import { atDeskNow, cosmeticList } from "../../../modules/pharmacy/cosmetics";
import { billPrint } from "./bill-print";
import { helpingAt } from "./drawer";
import type { OpenRow } from "./invoice-table";
import { COUNTER, PAYERS, READERS, rp } from "./labels";
import { patientPackages, usableToday } from "../../../modules/packages/packages";
import { packageServices } from "../../../modules/packages/contents";
import { surveyUrl } from "../../../modules/crm/surveys/surveys";
import { packageUses, type PackageUse } from "./package-use";
import { packageSale, saleVisitNext, visitNext } from "./visit-next";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" }
  | { kind: "choose"; role: string; branches: { id: string; name: string; timezone?: string }[] }; // "Semua Cabang": it asks, and never shows the first branch as if it were all
type Branch = { id: string; name: string; timezone: string };
type Base = { ctx: RenderedContext; role: string; branches: { id: string; name: string; timezone?: string }[] };
const missing = (e: unknown) => e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN");
export const zoneOf = (branches: { id: string; timezone?: string }[], branchId: string | null | undefined) =>
  branches.find((b) => b.id === branchId)?.timezone ?? "Asia/Jakarta";
export const receiptZone = async (db: Db, id: string) =>
  (await db.query<{ tz: string }>(`select b.timezone as tz from receipts r join branches b on (b.tenant_id, b.id) = (r.tenant_id, r.branch_id) where r.id = $1`, [id])).rows[0]?.tz ?? "Asia/Jakarta";

// `one`: a page of one branch; `cabang` is the branch its address names.
export async function frame<T>(fn: (db: Db, role: string, active: string | null, staffId: string, branches: Branch[]) => Promise<T>, one?: { cabang?: string }): Promise<NotOk | ({ kind: "ok" } & Base & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if ((c.actingRole === "manager" || c.actingRole === "fo_cashier") && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const branches = (await db.query(`select id, name, timezone from branches order by name, id`)).rows as Branch[];
      if (one && branches.length > 1 && !pick(one.cabang, c.activeBranchId ?? null)) return { kind: "choose" as const, role: c.actingRole, branches };
      return { kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, branches, ...(await fn(db, c.actingRole, c.activeBranchId ?? null, c.staffId, branches)) };
    });
  } catch (e) {
    if (missing(e)) return { kind: "not-found" };
    throw e;
  }
}
// ?cabang= first, then the branch of the header; with neither the page asks (frame `one`), or the only branch is taken.
const pick = (cabang: string | undefined, active: string | null) => (cabang && UUID.test(cabang) ? cabang : active);
// E1-08: a consultation row owing the fee may be exempted by a free control of the patient still valid, or by an unused kontrol_gratis
// complaint (control_list, Kasir readers; 0162 'complaints').
export type FreeControl = Pick<Control, "id" | "item" | "control_date" | "valid_until">;
export const loadQueue = (cabang?: string) => frame(async (db, role, active, _staffId, branches) => {
  const q = { products: [], ...((await kasirQueue(db, pick(cabang, active))) as Partial<KasirQueue>) } as KasirQueue; // products: 0232 (a database without it has none)
  const controls: Record<string, FreeControl[]> = {};
  const complaints: Record<string, WaiverComplaint[]> = {};
  const due = q.consultation_due ?? [];
  const lists = await controlsByPatient(db, due.flatMap((r) => r.patient ? [r.patient.id] : []));
  for (const r of due) {
    if (!r.patient) continue;
    const list = lists.get(r.patient.id)!;
    controls[r.visit_id] = list.controls.filter((c) => c.state === "scheduled").map(({ id, item, control_date, valid_until }) => ({ id, item, control_date, valid_until }));
    complaints[r.visit_id] = list.complaints ?? [];
  }
  const additions = (await kasirAdditionQueue(db, q.branch.id)) as AdditionQueueRow[];
  const notes = role === "fo_cashier" || role === "manager" ? await unreadNotes(db, q.branch.id) : 0; // MF-3: left by the shift before
  const refunds = PAYERS.has(role) ? await refundsToPay(db, q.branch.id) : 0; // AU-money-9: approved, the patient waits for the money
  const openTotal = q.open.length < 200 ? q.open.length : (await openBills(db, q.branch.id, 1)).total;
  return { q, openTotal, tz: zoneOf(branches, q.branch.id), controls, complaints, additions, notes, refunds, pickups: (await pickups(db, role, q.branch.id)).length };
}, { cabang });
/** Tagihan Terbuka: the bills with something left to pay, each with what was sold on it (AU-money-24). */
export const loadOpen = (cabang?: string, page = 1) => frame(async (db, _role, active, _staffId, branches) => {
  const l = (await openBills(db, pick(cabang, active), page)) as OpenBills;
  const packages = new Set((await db.query<{ id: string }>(`select invoice_id as id from packages where invoice_id = any($1::uuid[])`, [l.rows.map((r) => r.id)])).rows.map((r) => r.id));
  return { l, tz: zoneOf(branches, l.branch.id), open: l.rows.map((r): OpenRow => ({ ...r, sold: packages.has(r.id) ? "Paket" : r.visit_id ? "Kunjungan" : "Jual Cepat" })) };
}, { cabang });
// P09: the old prices of a printed list; before 0284 there are none
type Reader = Parameters<typeof waitingPickups>[0];
const listedReady = async (db: Reader) => Boolean((await db.query<{ t: string | null }>(`select to_regclass('public.line_listed_prices') as t`)).rows[0].t);
const former = async (db: Reader, branch: string, items: string[]) => (items.length && (await listedReady(db)) ? formerPrices(db, branch, [...new Set(items)].slice(0, 200)) : {});
export async function loadInvoice(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db, role, active, staffId, branches) => {
    const inv = (await kasirInvoice(db, id)) as KasirInvoice;
    // P3B (0328): paid cosmetics on this bill that the front office itself may hand over now
    const waits = role === "fo_cashier" && active && inv.outstanding === 0 ? inv.lines.flatMap((l) => (l.dispensing && ["queued", "prepared"].includes(l.dispensing.state) ? [l.dispensing.id] : [])) : [];
    const atDesk = waits.length > 0 ? atDeskNow(await cosmeticList(db)).filter((w) => waits.includes(w.id)).map((w) => ({ id: w.id, name: w.item.name })) : [];
    // Who decides a void here (SET-43 "void"): a manager on the issue day then the owner, or always the owner (kasir_manager_may_void).
    const v = (await db.query(`select setting_value_at('SET-43', null, clock_timestamp()) ->> 'void' as s`)).rows[0];
    // E1-17: the sale attribution and the BCs of the tagihan's branch (a non-counter, issued tagihan only).
    const attribution = inv.state === "issued" && !inv.counter ? ((await kasirSaleAttribution(db, inv.id)) as SaleAttribution) : null;
    const staff = attribution ? ((await kasirBranchStaff(db, inv.branch.id)) as BranchStaff) : null;
    // One path (N01): the visit's next step once this bill has nothing left to pay.
    const next = inv.visit_id && inv.state === "issued" && inv.outstanding === 0 ? await visitNext(db, role, inv.visit_id, inv.branch.id) : null;
    // A package bill has no visit of its own: when its patient is here now, the cashier goes on with that visit (reserve the session, bill the rest).
    const onSale = !inv.visit_id && !inv.counter && inv.patient && inv.state === "issued" && inv.outstanding < inv.total ? await saleVisitNext(db, role, inv.patient.id, inv.branch.id) : null;
    const useToday = onSale && !onSale.reserved && (role === "fo_cashier" || role === "manager") ? await usableToday(db, inv.id, onSale.id) : null; // MF-8
    // P03: what the pharmacist cancelled after it came on this bill, while the bill still asks money for it.
    const fully = inv.state === "issued" && inv.outstanding === 0;
    // 0249: what was taken off this bill after it was issued, per line; money of an item that was taken off is no payment of this bill any more.
    const takeOffRows = (await db.query<{ id: string; q: number; c: string; m: string; receipt_id: string | null }>(
      `select invoice_line_id as id, quantity as q, cancelled_amount::bigint as c, moved_amount::bigint as m, receipt_id from invoice_line_take_offs where invoice_id = $1`, [inv.id])).rows;
    const taken: Record<string, { quantity: number; cancelled: number; moved: number }> = {};
    const moves: string[] = [];
    for (const x of takeOffRows) {
      const t = taken[x.id] ?? (taken[x.id] = { quantity: 0, cancelled: 0, moved: 0 });
      t.quantity += Number(x.q);
      t.cancelled += Number(x.c);
      t.moved += Number(x.m);
      if (x.receipt_id) moves.push(x.receipt_id);
    }
    // Of a visit the reader names the lines; a bill without one (counter, repeat) knows it from its own lines.
    const cancelled = inv.state !== "issued" ? [] : inv.visit_id ? (((await kasirVisitLines(db, inv.visit_id)) as Partial<VisitLines>).stopped ?? []).filter((x) => x.invoice_id === inv.id)
      : inv.lines.filter((l) => l.dispensing?.state === "cancelled" && Number(l.line_total) > (taken[l.id]?.cancelled ?? 0) + (taken[l.id]?.moved ?? 0)).map((l) => ({ line_id: l.id, name: l.name }));
    const stopped = fully ? [] : cancelled;
    // Paid in full: the money goes back by Ajukan Refund, until it is asked for (`room` is what is left of the payment).
    const back = !fully || cancelled.length === 0 ? [] : (await refundOptions(db, inv.id)).lines.filter((l) => l.room > 0 && cancelled.some((x) => x.line_id === l.id)).map((l) => ({ id: l.id, name: l.name, room: l.room }));
    // P06: why a line was discounted by hand
    const why = Object.fromEntries((await db.query(`select invoice_line_id id, reason, note, waives_fee fee from line_discount_reasons where invoice_line_id = any($1::uuid[])`, [inv.lines.map((l) => l.id)])).rows
      .map((x) => [x.id as string, [REASON_LABEL[x.reason as DiscountReason], x.note, x.fee && "Biaya konsultasi ikut gratis"].filter(Boolean).join(" · ")]));
    // P09: a line at the old price of a printed list, with the price it would have had
    const listed = Object.fromEntries((!(await listedReady(db)) ? [] : (await db.query(`select invoice_line_id id, system_price, note from line_listed_prices where invoice_line_id = any($1::uuid[])`, [inv.lines.map((l) => l.id)])).rows)
      .map((x) => [x.id as string, `Harga lama di daftar, bukan ${rp(Number(x.system_price))} · ${x.note as string}`]));
    // the refunds asked for on this bill, a refused one not
    // (`covered`: what Batalkan Item moved on to other items of this bill, so it is no refund; `moves`: the receipts of that step)
    const refunds = (await db.query<{ id: string; state: string; destination: string; amount: number; covered: number }>(`select r.id, r.state, r.destination, r.amount::float8 as amount, coalesce(o.covered_amount, 0)::float8 as covered
      from refunds r left join invoice_line_take_offs o on o.refund_id = r.id where r.invoice_id = $1 and r.state <> 'failed' order by r.requested_at`, [inv.id])).rows;
    // One read for all package facts of this bill: packaged lines, SET-9 min_dp, and package-with-goods bundle flag.
    const pkgRows = (await db.query<{ id: string | null; state: string; min_dp: string | null }>(
      `select invoice_line_id as id, state, min_dp from packages where invoice_id = $1`, [inv.id])).rows;
    const packaged = pkgRows.flatMap((x) => (x.id ? [x.id] : []));
    // Something other than goods on the bill: only a service, or a package of them, can bring a free control.
    const care = Boolean((await db.query(`select 1 from catalog_items where id = any($1::uuid[]) and kind <> 'product' limit 1`, [inv.lines.map((l) => l.item_id)])).rows[0]);
    // SET-9: what the first payment of a package has to be at least; nothing once something was paid
    const minDp = !inv.visit_id && !inv.counter && inv.state === "issued" && inv.outstanding === inv.total
      ? Number(pkgRows.find((x) => x.state === "active")?.min_dp ?? 0) : 0;
    const { due, lost } = inv.state === "issued" && inv.outstanding > 0 && inv.lines.some((l) => l.promo_code) ? await promoBill(db, inv.id) : { due: [], lost: [] };
    const waiting = inv.state === "issued" ? inv.lines.filter((l) => l.dispensing?.state === "queued") : [];
    // paid lines hold their stock themselves: only an unpaid bill asks whether there is any
    const stock: FreeStock = inv.outstanding > 0 ? await freeStock(db, inv.branch.id, waiting.map((l) => l.item_id)) : {};
    const short = shortOf(waiting.map((l) => ({ itemId: l.item_id, quantity: l.quantity })), stock).map((x) => ({ ...x, name: waiting.find((l) => l.item_id === x.itemId)!.name }));
    // MF-6: what the voucher row may name
    const platforms = inv.tenders.some((t) => t.method === "voucher" && t.available) ? (await voucherPlatforms(db)).filter((x) => x.active).map((x) => x.name) : [];
    const payable = await payableNow(db, inv);
    const helping = inv.state === "issued" && inv.can_pay && payable > 0 ? await helpingAt(db, { staffId, actingRole: role }, inv.branch.id) : null;
    return { inv, payable, helping, tz: zoneOf(branches, inv.branch.id), platforms, short, why, listed, due, lost, minDp, voidOwnerOnly: v?.s === "owner", attribution, bcs: staff?.bcs ?? [], next, onSale, useToday, bundle: !inv.visit_id && !inv.counter && inv.lines.length > 1 && inv.lines.some((l) => l.dispensing) && pkgRows.length > 0, stopped, back, taken, refunds, moves, packaged, atDesk, care };
  });
}
export async function loadBillPrint(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame((db, _role, _active, staffId) => billPrint(db, id, staffId));
}
export async function loadVisit(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db, role, _active, _staffId, branches) => {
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
      // an addition of more than one time is wanted today whole: a session pays none of it
      ...additions.additions.filter((a) => !a.invoice_line_id && !a.session && !a.free && a.quantity === 1)].map((l) => ({ item_id: l.item_id, name: l.name, quantity: l.quantity }));
    let uses: PackageUse[] = [];
    if (open.length > 0) {
      const holds = await packageServices(db, packages.map((x) => x.item_id));
      uses = packageUses(v.visit_id, v.branch_id, open, await patientPackages(db, v.patient!.id), packages.filter((x) => x.patient).map((x) => ({ name: x.name ?? "Paket", services: holds[x.item_id] ?? [], href: packageSale(x) })));
    }
    // Ubah Pilihan (0615): the front desk hears "tidak jadi" when the price is named
    const made = role === "fo_cashier" && !v.closed && !issued && v.lines.length > 0 ? await madeChoice(db, v.visit_id) : null;
    // what may still be handed out, for the lines that are about to be billed
    const stock: FreeStock = !v.closed && PAYERS.has(role) ? await freeStock(db, v.branch_id, [...v.lines, ...v.products, ...v.rebill].map((x) => x.item_id)) : {};
    return { v, tz: zoneOf(branches, v.branch_id), made, stock, uses, issued, arrived, packages, offers, touchUps, former: old, additions: additions.additions, collectors: staff?.collectors ?? [], covered, next: covered ? await visitNext(db, role, v.visit_id, v.branch_id) : null };
  });
}
// P17: before 0253 there are none; the auditor may not read them
const pickups = async (db: Parameters<typeof waitingPickups>[0], role: string, branch: string) =>
  COUNTER.has(role) && (await db.query<{ t: string | null }>(`select to_regclass('public.prescription_pickups') as t`)).rows[0].t ? waitingPickups(db, branch) : [];
export const loadCounter = (cabang: string | undefined, query: string | undefined, permintaan?: string) => frame(async (db, role, active) => {
  const q = (await kasirQueue(db, pick(cabang, active))) as KasirQueue;
  const found = (await kasirCounterItems(db, q.branch.id, query?.slice(0, 80) || null)) as CounterItem[];
  const stock = await freeStock(db, q.branch.id, found.map((x) => x.item_id));
  const photos = await itemPhotos(db, found.map((x) => x.item_id));
  const items = found.map((x) => ({ ...x, stock: stock[x.item_id] ?? null, photo: photos[x.item_id] ?? null }));
  // 0654: a patient asked for these from the Halaman Pasien; what this branch may not sell now is named, not dropped in silence
  const asked = permintaan && UUID.test(permintaan) && (role === "fo_cashier" || role === "manager") ? await requestSale(db, permintaan) : null;
  const lines: (CounterItem & { stock: FreeStock[string] | null; quantity: number })[] = [];
  for (const i of asked?.items ?? []) {
    const c = ((await kasirCounterItems(db, q.branch.id, i.code.slice(0, 80))) as CounterItem[]).find((x) => x.item_id === i.item_id);
    if (c) lines.push({ ...c, stock: (await freeStock(db, q.branch.id, [c.item_id]))[c.item_id] ?? null, quantity: i.quantity });
  }
  const request = asked && { id: permintaan!, bill: (await requestBills(db, [permintaan!])).find((b) => b.live) ?? null, patient: asked.patient, lines, gone: asked.items.filter((i) => !lines.some((l) => l.item_id === i.item_id)).map((i) => i.name) };
  return { request, branch: q.branch, items, offers: COUNTER.has(role) ? await promoOffers(db, q.branch.id) : [], former: await former(db, q.branch.id, [...new Set([...items, ...lines].map((x) => x.item_id))]), pickups: await pickups(db, role, q.branch.id), waits: role === "fo_cashier" || role === "manager" ? await stockWaits(db) : [] };
}, { cabang });
export async function loadReceipt(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(async (db, role) => {
    const r = (await getReceipt(db, id)) as Receipt;
    const inv = r.invoice_id ? ((await kasirInvoice(db, r.invoice_id)) as KasirInvoice) : null;
    // One path (N01): what is still owed, else the visit's next step; a sale without a visit offers the next booking of its patient.
    const next = inv?.visit_id && inv.state === "issued" && inv.outstanding === 0 ? await visitNext(db, role, inv.visit_id, inv.branch.id) : null;
    // MW-13: a payment for a package offers Kartu Sisa Paket
    const card = inv?.state === "issued" ? (await db.query<{ p: string }>(`select patient_id as p from packages where invoice_id = $1 and state = 'active' limit 1`, [inv.id])).rows[0]?.p ?? null : null;
    return { r, tz: await receiptZone(db, id), card, survey: await surveyUrl(db, id), owes: inv?.state === "issued" ? inv.outstanding : 0, next };
  });
}
