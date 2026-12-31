// Paket & Saldo data (UX-13; T-076). The database decides who reads: owner, finance and the auditor tenant-wide (masked
// for the auditor), manager and FO/cashier at their active branch; admin pusat only Isi Paket.
import { unscheduledPlans } from "../../../../modules/clinical/plans/plans";
import { payoutOptions } from "../../../../modules/cashier/refunds/refunds";
import { vatPaidPart } from "../../../../modules/tax/balance-vat";
import "server-only";
import { intervalDays } from "../../../../modules/treatment/intervals";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { patientBalance, type PatientBalance } from "../../../../modules/balance/balance";
import { openingDeposits, type OpeningDeposit } from "../../../../modules/cashier/deposits/deposits";
import { patientMember } from "../../../../modules/promo/members";
import { promoOffers } from "../../../../modules/promo/offers";
import { drawerHolds } from "../../../../modules/cashier/shifts/shifts";
import { DP_REFUNDERS, PAYERS } from "../labels";
import { readyFacts } from "../../../../modules/privacy/contacts/contacts";
import { takesPaylater } from "../../../../modules/cashier/kasir/methods";
import { kasirBranchStaff, kasirPatientSaleOptions, type BranchStaff, type PatientSaleOptions } from "../../../../modules/cashier/kasir/kasir";
import { commercialCatalog } from "../../../../modules/catalog/catalog";
import {
  owedElsewhere, packageContents, packageProductChoices, patientPackages, sessionSubstitutions, type PackageContents, type PatientPackages, type SessionSubstitution,
} from "../../../../modules/packages/packages";
import { bundleProducts } from "../../../../modules/packages/contents";
import { expiringPackages, unscheduledPackages, packageExtension } from "../../../../modules/packages/extension";
import { instalmentSchedules, type InstalmentSchedules } from "../../../../modules/packages/schedules/schedules";
import type { ActingContext } from "../../../../modules/org/identity";
import { helpingAt } from "../drawer";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const READERS = new Set(["owner", "manager", "fo_cashier", "finance", "auditor"]);
const MATCHERS = new Set(["owner", "manager", "fo_cashier"]); // import_opening_deposit_match
export const EDITORS = new Set(["owner", "admin_pusat"]);
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; editor?: boolean; role?: string } | { kind: "no-branch" } | { kind: "not-found" };
const missing = (e: unknown) => e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN");

async function frame<T>(allowed: Set<string>, fn: (db: Db, role: string, branch: string | null, who: ActingContext) => Promise<T>): Promise<NotOk | ({ kind: "ok"; ctx: RenderedContext; role: string } & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  // editor: a role that may open Isi Paket (owner, admin pusat) though it may not read here (HYG-AUDIT-39 W7).
  if (!c || !allowed.has(c.actingRole)) return { kind: "forbidden", editor: !!c && EDITORS.has(c.actingRole), role: c?.actingRole };
  if (["manager", "fo_cashier", "bc"].includes(c.actingRole) && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, ...(await fn(db, c.actingRole, c.activeBranchId ?? null, c)) }));
  } catch (e) {
    if (missing(e)) return { kind: "not-found" };
    throw e;
  }
}
// The page itself reads no patient: the search is a POST action (search-action.ts, HYG-AUDIT-106).
export const loadSearch = () => frame(READERS, async () => ({}));
// A booking deposit of the patient (T-077, DP Booking): read under RLS booking_deposits_read (the Kasir readers of the receiving branch).
export type DepositRow = { id: string; amount: number; state: "held" | "applied" | "moved_to_balance" | "forfeited" | "refunded" | "opening_reversed"; received_at: string; receipt_id: string | null; method: string; /** the reader's drawer can pay it back in cash (0556) */ inDrawer: boolean };
/** `amount` null: front office, who has to type it (rulebook 14). */
export type PageOpening = Omit<OpeningDeposit, "amount"> & { amount: number | null };
export async function loadPatient(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(READERS, async (db, role, activeBranch, who) => {
    const p = (await patientPackages(db, id)) as PatientPackages;
    const b = (await patientBalance(db, id)) as PatientBalance;
    // The reminder schedule of each active package that can take one (T-083; a package paid in full at sale takes none).
    const schedules: Record<string, InstalmentSchedules> = {};
    // The reader answers a manager and FO/cashier for packages of their own branch only; asked for another one it says "not found" and the whole page did.
    const own = (k: PatientPackages["packages"][number]) => !["manager", "fo_cashier"].includes(role) || k.sold_branch.id === activeBranch;
    for (const x of p.packages.filter((k) => k.state === "active" && k.min_dp < k.price && own(k))) schedules[x.id] = (await instalmentSchedules(db, { packageId: x.id })) as InstalmentSchedules;
    // Rulebook 14: front office types the amount of an imported DP and the database compares it, so until it is attached the amount stays on the server (0659: the database does not tell it either; this is the second lock).
    const blind = role === "fo_cashier";
    // The patient's deposits, newest first. Deposits table only (the auditor and finance read it, not appointments); the patient
    // id as the reader resolved it (a merged duplicate's own deposits stay with its id — lazy: a merge-aware reader would add them).
    const paidIn = p.patient ? ((await db.query(
      `select d.id, d.amount::bigint as amount, d.state, d.received_at, d.receipt_id, d.method, d.branch_id from booking_deposits d
        where d.patient_id = $1 and not ($2 and d.is_opening and d.appointment_id is null and d.state in ('held', 'opening_reversed'))
        order by d.received_at desc limit 20`, [p.patient.id, blind])).rows.map((r) => ({ id: r.id as string, amount: Number(r.amount),
        state: r.state as DepositRow["state"], received_at: new Date(r.received_at).toISOString(), receipt_id: (r.receipt_id as string | null) ?? null, method: r.method as string, branch: r.branch_id as string }))) : [];
    const deposits: DepositRow[] = [];
    for (const { branch: at, ...x } of paidIn) deposits.push({ ...x, inDrawer: x.state === "held" && x.method === "cash" && DP_REFUNDERS.has(role) && (role === "owner" || at === activeBranch) && (await drawerHolds(db, at, x.amount)) });
    // HYG-AUDIT-114: imported deposits still without an appointment, each with the appointments it may be attached to.
    const opening: PageOpening[] = (p.patient && MATCHERS.has(role) ? await openingDeposits(db, p.patient.id) : []).map((d) => ({ ...d, amount: blind ? null : Number(d.amount) }));
    // HYG-AUDIT-2 R3 (E1-01, E1-10, E1-17), at the active branch only (a sale and a DP are taken at a branch): the package items with the
    // branch price and the appointments owing a booking DP (0148 kasir_patient_sale_options), and the branch BCs (kasir_branch_staff).
    const branch = activeBranch;
    const opts = branch && p.patient ? ((await kasirPatientSaleOptions(db, branch, p.patient.id)) as PatientSaleOptions) : null;
    const goods = await bundleProducts(db, (opts?.packages ?? []).map((x) => x.item_id)); // MF-8
    const packages = (opts?.packages ?? []).map((x) => ({ ...x, price: x.price == null ? null : Number(x.price), goods: goods[x.item_id] }));
    const offers = branch && p.patient && packages.length > 0 ? await promoOffers(db, branch, p.patient.id) : [];
    const dpDue = (opts?.dp_due ?? []).map((x) => ({ ...x, amount: Number(x.amount) }));
    const bcs = branch ? ((await kasirBranchStaff(db, branch)) as BranchStaff).bcs : [];
    // HYG-AUDIT-22 Tukar Sesi (19 §2.7, BILL-11): the latest substitution of each session of the active packages, and for FO/manager at the
    // active branch the services to swap to with the branch price (catalog_commercial names; catalog_branch_price, the price the request takes).
    const live = p.packages.filter((x) => x.state === "active").map((x) => x.id);
    const subs: SessionSubstitution[] = live.length && p.patient ? await sessionSubstitutions(db, p.patient.id) : [];
    const names = new Map<string, string>();
    for (const c of await commercialCatalog(db)) if (c.kind === "service") names.set(c.itemId, c.name);
    const swap = p.can_reserve && branch && live.length && names.size ? (await db.query(
      `select x::text as id, catalog_branch_price(x, $2, clock_timestamp())::bigint as price from unnest($1::uuid[]) x`, [[...names.keys()], branch])).rows
      .filter((r) => r.price != null && Number(r.price) >= 1).map((r) => ({ id: r.id as string, name: names.get(r.id as string) ?? "Layanan", price: Number(r.price) }))
      .sort((x, y) => x.name.localeCompare(y.name, "id")) : [];
    // T8 (0339), a PKP only: the part of the balance whose VAT is paid, and the taxed packages whose close would still lower the VAT (rule not switched on)
    const vatPaid = p.patient ? await vatPaidPart(db, p.patient.id) : 0;
    const taxed = live.length === 0 ? [] : (await db.query<{ id: string }>(`select k.id from packages k join invoice_lines l on l.tenant_id = k.tenant_id and l.id = k.invoice_line_id
        where k.id = any($1::uuid[]) and l.vat_amount > 0 and not feature_gate_open('balance_vat_kept')`, [live])).rows.map((r) => r.id);
    // 0358: the part of the balance that goes back through a paylater provider; only the roles that ask for a payout see it
    const paylater = p.patient && Number(b?.balance ?? 0) > 0 && PAYERS.has(role) ? ((await payoutOptions(db, p.patient.id)).paylater ?? 0) : 0;
    // the receipt of each Isi Saldo: to print it again, or to correct its method
    const paid = b.entries.flatMap((e) => (e.kind === "top_up" && e.source_id ? [e.source_id] : []));
    const receipts = paid.length === 0 ? {} : Object.fromEntries((await db.query<{ id: string; receipt_id: string }>(
      `select id, receipt_id from balance_top_ups where id = any($1::uuid[])`, [paid])).rows.map((r) => [r.id, r.receipt_id])) as Record<string, string>;
    // MW-11: what the patient owes at other branches and can pay here
    const elsewhere = branch && p.patient && PAYERS.has(role) ? await owedElsewhere(db, p.patient.id, branch) : [];
    const member = p.patient ? await patientMember(db, p.patient.id) : null; // MF-5
    return { helping: await helpingAt(db, who, branch), member, elsewhere, receipts, takesPaylater: await takesPaylater(db), paylater, vatPaid, taxed, p, b, schedules, deposits, opening, packages, offers, bcs, dpDue, subs, swap, names: Object.fromEntries(names) as Record<string, string> };
  });
}
// MF-5 Jadi Member: the levels that are open and the periods of this patient.
export async function loadMember(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(PAYERS, async (db, _role, branch, c) => {
    const who = (await db.query(`select full_name, mrn from patients where id = $1`, [id])).rows[0] as { full_name: string; mrn: string } | undefined;
    return { helping: await helpingAt(db, c, branch), m: await patientMember(db, id), name: who?.full_name ?? null, mrn: who?.mrn ?? null, takesPaylater: await takesPaylater(db) };
  });
}
// MW-13 Kartu Sisa Paket: what is left, the clinic's name and the branch it is printed at.
export async function loadCard(id: string) {
  if (!UUID.test(id)) return { kind: "not-found" as const };
  return frame(READERS, async (db, _role, branch) => ({
    p: (await patientPackages(db, id)) as PatientPackages, facts: await readyFacts(db, branch),
    branch: branch ? (((await db.query(`select name from branches where id = $1`, [branch])).rows[0]?.name as string | undefined) ?? null) : null,
  }));
}
// The package items of the tenant with their active version (Isi Paket picks one) and the services to put in; also the named version while it
// waits for its review, so a new package can be filled before it is sold (N12).
export async function loadContents(version: string | undefined) {
  return frame(EDITORS, async (db) => {
    const packages = (await db.query(`select v.id, v.name, v.referenced_at is not null sold, v.state, v.validity_days validity, i.id item from catalog_versions v join catalog_items i on i.tenant_id = v.tenant_id and i.id = v.item_id
                                       where i.kind = 'package' and (v.state = 'active' or v.state = 'pending_review' and v.id = $1) order by v.name, v.id`,
                                     [version && UUID.test(version) ? version : null])).rows as { id: string; name: string; sold: boolean; state: string; validity: number | null; item: string }[];
    const services = (await db.query(`select i.id, v.name from catalog_items i join catalog_versions v on v.tenant_id = i.tenant_id and v.item_id = i.id and v.state = 'active'
                                       where i.kind = 'service' order by v.name, i.id`)).rows as { id: string; name: string }[];
    const products = await packageProductChoices(db); // MF-8
    const pick = version && UUID.test(version) ? version : packages[0]?.id;
    return { packages, services, products, contents: pick ? ((await packageContents(db, pick)) as PackageContents) : null, gaps: await intervalDays(db) };
  });
}
// P18: the last day of one package and its history; the packages about to end (owner, manager).
export const EXTENDERS = new Set(["owner", "manager"]);
export async function loadExtension(patient: string, pkg: string) {
  if (!UUID.test(patient) || !UUID.test(pkg)) return { kind: "not-found" as const };
  return frame(READERS, async (db) => ({ x: await packageExtension(db, pkg) }));
}
/** Who reads Belum Dijadwalkan (package_unscheduled). */
export const PLANNERS = new Set(["owner", "manager", "fo_cashier", "central_cs", "bc"]);
export const loadUnscheduled = () => frame(PLANNERS, async (db) => ({ ...(await unscheduledPackages(db)), plans: await unscheduledPlans(db) }));
export const loadExpiring = () => frame(EXTENDERS, (db) => expiringPackages(db));
