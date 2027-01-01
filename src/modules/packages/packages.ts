// Paket (PR-20, BILL-7..11, BILL-16, BILL-24, BILL-25; T-076, migration 0091, DEC-087). Server code over the package
// definers; every call runs inside withTenantContext and the database decides authority, the branch, the unlocking by
// paid value and the money moves. A package is sold on a Kasir invoice (openKasirInvoice with a patient and no visit,
// issueKasirInvoice with its one package line) and paid by ordinary Terima receipts (Bayar Cicilan).
import type pg from "pg";
import { CommandError, lockClinic, runCommand, type Json } from "../../lib/command";
import { assertProductionGoLive } from "../vendor/profile/profile";
import { type BundleProduct, contentsMark, heldBy, savedMark } from "./contents";
import { refusals } from "../refusals";

export class PackageError extends CommandError {}
type Held = ReturnType<typeof heldBy>;
/** Somebody else saved this package's contents after the form was opened. `rows` is what it holds now, `waiting` what its change that waits for a
 *  review holds when somebody filled that one apart; `mark` is what a person who read both sends back as `seen`. */
export class PackageContentsChanged extends PackageError {
  readonly mark: string;
  constructor(readonly rows: Held, readonly waiting?: Held) {
    super("ERR_VERSION_CONFLICT", "package_contents_changed");
    this.mark = savedMark(rows, waiting);
  }
}
const KNOWN = new Set([
  "ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT", "ERR_NOT_AVAILABLE",
  "ERR_SESSION_NOT_UNLOCKED", "ERR_PACKAGE_EXPIRED", "ERR_MIN_DP_NOT_MET", "ERR_BALANCE_INSUFFICIENT", "ERR_APPROVER_IS_REQUESTER",
]);
export const { call } = refusals(PackageError, KNOWN);
// `before` and `after` run inside the command, `after` under the locks it took; a refusal it throws undoes the command.
export async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, sql: string, args: unknown[],
  after?: (c: pg.ClientBase) => Promise<void>, before?: (c: pg.ClientBase) => Promise<void>) {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<T>(db, { command: name, key, body }, async (c) => {
    await before?.(c);
    const r = ((await c.query(sql, args)).rows[0]?.r ?? null) as T;
    await after?.(c);
    return r;
  }));
  if (!out.ok) throw out.error;
  return { result: out.result, replayed: out.replayed };
}

// ── Writers ─────────────────────────────────────────────────────────────────────────────────────────────────────

// The contents belong to the package: a change that waits for its review copied them when it was made (package_contents_carry), so it gets the new
// ones too, or its approval would bring the old ones back. A replaced version is refused: a page left open would save where nobody sells (N12).
// `seen` is the savedMark the person had on the screen: contents saved by somebody else since then are not overwritten unread (0263 wave), nor are
// those of the waiting change when somebody filled that one apart.
export async function setPackageContents(db: pg.ClientBase, key: string, versionId: string, rows: { serviceItemId: string; count: number }[], seen?: string, products?: { itemId: string; quantity: number }[]) {
  const goods = products && JSON.stringify(products.map((x) => ({ item_id: x.itemId, quantity: x.quantity }))); // MF-8; left out: the products stay as they are
  const p = { rows: rows.map((r) => ({ service_item_id: r.serviceItemId, count: r.count })) };
  await command(db, "package_contents_set", key, { version_id: versionId, contents: p, ...(seen === undefined ? {} : { seen }), ...(goods ? { products: goods } : {}) }, `select package_contents_set($1, $2::jsonb) as r`, [versionId, JSON.stringify(p)], async (c) => {
    const { state, waiting } = (await c.query(`select v.state, (select w.id from catalog_versions w where w.item_id = v.item_id and w.state = 'pending_review' and w.id <> v.id) waiting
                                                 from catalog_versions v where v.id = $1`, [versionId])).rows[0] ?? {};
    if (state !== "active" && state !== "pending_review") throw new PackageError("ERR_VERSION_CONFLICT", "package_replaced");
    const both = state === "active" && waiting ? [versionId, waiting as string] : [versionId];
    if (both[1]) await c.query(`select package_contents_set($1, $2::jsonb)`, [waiting, JSON.stringify(p)]);
    if (goods) for (const v of both) await c.query(`select package_products_set($1, $2::jsonb)`, [v, goods]);
  }, seen === undefined ? undefined : async (c) => {
    await lockClinic(c); // two saves at once are compared one after the other
    const now = (await c.query(`select package_contents_get($1) as r`, [versionId])).rows[0].r as PackageContents;
    const v = (await c.query(`select v.state, (select w.id from catalog_versions w where w.item_id = v.item_id and w.state = 'pending_review' and w.id <> v.id) waiting
                                from catalog_versions v where v.id = $1`, [versionId])).rows[0] ?? {};
    if (!now.can_edit || now.sold || (v.state !== "active" && v.state !== "pending_review")) return; // sold and replaced have their own answer
    const next = v.state === "active" && v.waiting ? heldBy((await c.query(`select package_contents_get($1) as r`, [v.waiting])).rows[0].r as PackageContents) : undefined;
    const has = heldBy(now);
    const [read, readNext] = seen.split("|");
    const [mark, fresh] = [contentsMark(has), contentsMark([...p.rows, ...(products ?? []).map((x) => ({ service_item_id: `+${x.itemId}`, count: x.quantity }))])];
    if (![read, fresh].includes(mark) || (next && ![mark, fresh, readNext].includes(contentsMark(next)))) {
      throw new PackageContentsChanged(has, next && contentsMark(next) !== mark ? next : undefined);
    }
  });
}
// `seen`: how many sessions of the package the page showed as reserved. Two people who pressed Pesan Sesi for the same visit took two sessions for one
// treatment; the second page is refused and read again (the caller's transaction rolls back). A resend of the same key answers as before.
export async function reserveSession(db: pg.ClientBase, key: string, packageId: string, visitId: string, serviceItemId?: string, seen?: number) {
  const p: Record<string, Json> = serviceItemId ? { service_item_id: serviceItemId } : {};
  const out = await command<{ session_id: string }>(db, "package_reserve", key, { package_id: packageId, visit_id: visitId, reserve: p },
    `select package_reserve($1, $2, $3, $4::jsonb) as r`, [key, packageId, visitId, JSON.stringify(p)]);
  if (seen !== undefined && !out.replayed) {
    const now = Number((await db.query(`select count(*) n from package_sessions where package_id = $1 and state = 'reserved'`, [packageId])).rows[0].n);
    if (now !== seen + 1) throw new PackageError("ERR_VERSION_CONFLICT", "session_moved");
  }
  return { sessionId: out.result.session_id, replayed: out.replayed };
}
// MF-8 "Pakai Hari Ini": the treatments of a package that the patient takes today, one session each, straight after the payment. A treatment that has its session for
// this visit already is left alone, so a second press, also from another screen, reserves nothing more. `short`: treatments the payment does not cover yet.
export type UsableToday = { packageId: string; visitId: string; services: { id: string; name: string }[] };
export async function usableToday(db: pg.ClientBase, invoiceId: string, visitId: string): Promise<UsableToday | null> {
  const rows = (await db.query(`select s.package_id::text as p, s.service_item_id::text as id, min(s.seq) as seq, min(c.name) as name from packages k join package_sessions s on s.package_id = k.id
      left join catalog_commercial() c on c.item_id = s.service_item_id
     where k.invoice_id = $1 and k.state = 'active' and s.state = 'available' and not exists (select 1 from package_sessions x where x.package_id = k.id and x.service_item_id = s.service_item_id and x.reserved_visit_id = $2)
     group by 1, 2 order by seq`, [invoiceId, visitId])).rows;
  return rows.length === 0 ? null : { packageId: rows[0].p, visitId, services: rows.map((r) => ({ id: r.id, name: r.name ?? "Layanan" })) };
}
export async function reserveToday(db: pg.ClientBase, key: string, packageId: string, visitId: string, serviceIds: string[]) {
  await lockClinic(db); // two screens at once: the second one sees what the first reserved
  const held = new Set((await db.query(`select service_item_id::text as id from package_sessions where package_id = $1 and reserved_visit_id = $2`, [packageId, visitId])).rows.map((r) => r.id as string));
  const out = { reserved: 0, already: 0, short: 0, billed: 0 };
  for (const [n, id] of [...new Set(serviceIds)].entries()) {
    if (held.has(id)) { out.already += 1; continue; }
    await db.query("savepoint use_today");
    try {
      await reserveSession(db, `${key}:${n}`, packageId, visitId, id);
      out.reserved += 1;
      await db.query("release savepoint use_today");
    } catch (e) {
      await db.query("rollback to savepoint use_today");
      const reason = e instanceof CommandError ? (e as { reason?: string }).reason ?? "" : "";
      if (reason.startsWith("need ")) out.short += 1;
      else if (reason === "service_billed") out.billed += 1;
      else throw e;
    }
  }
  return out;
}
export async function releaseSession(db: pg.ClientBase, key: string, sessionId: string) {
  await command(db, "package_release", key, { session_id: sessionId }, `select package_release($1) as r`, [sessionId]);
}
export async function cancelPackage(db: pg.ClientBase, key: string, packageId: string, reason: string) {
  const out = await command<{ package_id: string; state: string; to_balance: number; cancelled: number }>(db, "package_cancel", key,
    { package_id: packageId, reason }, `select package_cancel($1, $2) as r`, [packageId, reason]);
  return out.result;
}
export async function interruptedToBalance(db: pg.ClientBase, key: string, executionId: string) {
  const out = await command<{ entry_id: string; amount: number }>(db, "interrupted_to_balance", key, { execution_id: executionId },
    `select interrupted_to_balance($1, $2) as r`, [key, executionId]);
  return out.result;
}
export async function requestSubstitution(db: pg.ClientBase, key: string, sessionId: string, serviceItemId: string, reason: string) {
  const p = { service_item_id: serviceItemId, reason };
  const out = await command<string>(db, "package_substitution_request", key, { session_id: sessionId, substitution: p },
    `select package_substitution_request($1, $2, $3::jsonb) as r`, [key, sessionId, JSON.stringify(p)]);
  return { substitutionId: out.result };
}
export async function decideSubstitution(db: pg.ClientBase, key: string, substitutionId: string, approve: boolean, reason: string | null) {
  const out = await command<{ state: string; difference?: number }>(db, "package_substitution_decide", key, { substitution_id: substitutionId, approve, reason },
    `select package_substitution_decide($1, $2, $3) as r`, [substitutionId, approve, reason]);
  return out.result;
}
export type TopUp = { method: "cash" | "edc" | "transfer" | "qris_manual" | "paylater"; amount: number; cashTendered?: number; details?: Record<string, string> };
export async function topUpBalance(db: pg.ClientBase, key: string, patientId: string, branchId: string | null, t: TopUp) {
  const p: Record<string, Json> = { method: t.method, amount: t.amount };
  if (t.cashTendered !== undefined) p.cash_tendered = t.cashTendered;
  if (t.details) p.details = t.details;
  const out = await command<{ receipt_id: string; number: string; top_up_id: string; change: number }>(db, "balance_top_up", key,
    { patient_id: patientId, branch_id: branchId, top_up: p }, `select balance_top_up($1, $2, $3, $4::jsonb) as r`, [key, patientId, branchId, JSON.stringify(p)]);
  return { ...out.result, replayed: out.replayed };
}

// MW-11 (0483): a package or a debt of another branch, paid here: the money comes in at this branch as Isi Saldo and pays the other branch's bill from it.
export type OwedElsewhere = { kind: "package" | "receivable"; id: string; name: string; branch: string; owed: number; /** the least a first payment may be */ least: number; since: string | null };
export const owedElsewhere = (db: pg.ClientBase, patientId: string, branchId: string) =>
  call(async () => (await db.query(`select pay_elsewhere_list($1, $2) as r`, [patientId, branchId])).rows[0].r as OwedElsewhere[]);
export async function payElsewhere(db: pg.ClientBase, key: string, target: { kind: OwedElsewhere["kind"]; id: string; owed: number }, branchId: string | null, t: TopUp) {
  const p: Record<string, Json> = { method: t.method, amount: t.amount, owed: target.owed };
  if (t.cashTendered !== undefined) p.cash_tendered = t.cashTendered;
  if (t.details) p.details = t.details;
  const out = await command<{ receipt_id: string; number: string; change: number; owed: number }>(db, "pay_elsewhere", key,
    { kind: target.kind, id: target.id, branch_id: branchId, payment: p }, `select pay_elsewhere($1, $2, $3, $4, $5::jsonb) as r`, [key, target.kind, target.id, branchId, JSON.stringify(p)]);
  return { ...out.result, replayed: out.replayed };
}

// ── Readers ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type SessionRow = {
  id: string; seq: number; service_item_id: string; service: string | null; value: number; state: "available" | "reserved" | "redeemed" | "closed" | "reversed";
  visit_id: string | null; redeemed_at: string | null; redeemed_branch: string | null; pending_substitution: boolean;
  // P18 (0222): a counted session corrected (reversed), the session a replacement stands for, and the state of its latest correction request
  reversed_at: string | null; replaces_seq: number | null; reversal: "requested" | "denied" | "confirmed" | "rejected" | "approved" | null;
  patient: { id: string; name: string | null; mrn: string } | null; // T-082: the treated patient (owner or beneficiary)
};
export type PackageRow = {
  id: string; name: string; price: number; paid: number; min_dp: number; state: "active" | "expired" | "cancelled"; validity_end: string;
  // P18 (0220): the whole last day in the zone of the selling branch (YYYY-MM-DD), whether it is over, and what an extension or a restore did
  last_day: string; ended: boolean; extended: boolean; restored_from_id: string | null;
  // null for a package without an invoice of its own (imported, or restored after expiry)
  invoice_id: string | null; invoice_number: string | null; outstanding: number; sold_branch: { id: string; name: string };
  redeemed: number; reserved: number; unlocked_value: number; next_need: number | null; paid_unused_moved: number | null; remainder_cancelled: number | null;
  sessions: SessionRow[];
  // T-082 (PR-93): the sharing snapshot, the active beneficiaries and whether the role may add one.
  sharing_allowed: boolean; can_share: boolean;
  beneficiaries: { id: string; patient: { id: string; name: string | null; mrn: string }; granted_at: string }[];
};
// A package shared with the patient (a beneficiary projection: no billing fields, no other beneficiaries).
export type SharedPackageRow = {
  id: string; name: string; state: "active"; validity_end: string; last_day: string; ended: boolean; sold_branch: { id: string; name: string };
  shared_from: { id: string; name: string | null; mrn: string }; redeemed: number; reserved: number; unlocked_value: number; next_need: number | null;
  can_reserve: boolean; can_cancel: false; can_share: false;
  sessions: { id: string; seq: number; service_item_id: string; service: string | null; state: SessionRow["state"]; visit_id: string | null; mine: boolean }[];
};
export type PatientPackages = {
  patient: { id: string; name: string | null; mrn: string } | null; role: string; can_reserve: boolean; can_cancel: boolean; can_top_up: boolean;
  balance: number; packages: PackageRow[]; shared_packages: SharedPackageRow[]; visits: { id: string; checked_in_at: string }[];
  // 0162: interrupted treatments whose paid value can still move to the balance (interrupted_to_balance), and whether the role may move it.
  can_move_interrupted: boolean; interrupted: { id: string; finished_at: string; service: string | null; branch: { id: string; name: string } }[];
};
export const patientPackages = (db: pg.ClientBase, patientId: string) =>
  call(async () => (await db.query(`select package_patient_get($1) as r`, [patientId])).rows[0].r as PatientPackages);
export type PatientHit = { id: string; name: string | null; mrn: string; balance: number; active_packages: number };
export const searchPatients = (db: pg.ClientBase, query: string) =>
  call(async () => (await db.query(`select package_patient_search($1) as r`, [query])).rows[0].r as PatientHit[]);
export type PackageContents = { version_id: string; sold: boolean; can_edit: boolean; rows: { seq: number; service_item_id: string; service: string | null; count: number }[]; products: BundleProduct[] };
export const packageProductChoices = (db: pg.ClientBase) => call(async () => (await db.query(`select package_product_choices() as r`)).rows[0].r as { id: string; name: string }[]);
export const packageContents = (db: pg.ClientBase, versionId: string) =>
  call(async () => (await db.query(`select package_contents_get($1) as r`, [versionId])).rows[0].r as PackageContents);
// Tukar Sesi waiting for a doctor at the active branch (HYG-AUDIT-22, 0159 package_substitution_pending): doctor and facility head only.
// difference > 0 the patient pays it in Kasir (Tagih Selisih); < 0 it moves to the patient's balance on approval (BILL-11, BILL-25).
export type PendingSubstitution = {
  id: string; requested_at: string; patient: { id: string; name: string | null; mrn: string } | null; package: string; seq: number;
  old_service: string | null; new_service: string | null; old_value: number; new_price: number; difference: number; reason: string;
  requested_by: string | null; requested_as: "fo_cashier" | "manager" | "bc"; own: boolean;
};
export const pendingSubstitutions = (db: pg.ClientBase) =>
  call(async () => (await db.query(`select package_substitution_pending() as r`)).rows[0].r as PendingSubstitution[]);
// The substitutions of a patient's active packages for Paket & Saldo (0159 package_substitution_states, the Kasir readers): the latest request
// per session, and for an approved dearer one the issued tagihan billing the difference (billed).
export type SessionSubstitution = {
  id: string; session_id: string; new_service_item_id: string; state: "pending" | "approved" | "declined"; difference: number; billed: boolean; invoice_id: string | null;
};
export const sessionSubstitutions = (db: pg.ClientBase, patientId: string) =>
  call(async () => (await db.query(`select package_substitution_states($1) as r`, [patientId])).rows[0].r as SessionSubstitution[]);
