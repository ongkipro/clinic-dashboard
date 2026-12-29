// Siapkan & Serahkan (PR-18, UX-10, DATA-20, DATA-26; T-065, DEC-075). Every call runs inside withTenantContext; the
// database decides authority (pharmacist writes at the active branch; the doctor's prescription; BC / doctor / front
// office confirm the selection). Commands go through runCommand with the caller's key (production needs the go-live
// gate first); database errors are mapped outside it (a refusal rolls the attempt back whole). Results hold ids and
// codes only.
import type pg from "pg";
import { CommandError, type Json } from "../../lib/command";
import { type StepUp, verifyStepUp } from "../../auth/server";
import { CHECKS, type Check } from "./checks";
import type { DISPENSING_STATES, LABEL_KINDS, PRESCRIPTION_STATES } from "./schema";
import { refusals } from "../refusals";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT",
  "ERR_STOCK_UNFIT", "ERR_STOCK_INSUFFICIENT"]);

export class PharmacyError extends CommandError {}
const { call, command } = refusals(PharmacyError, KNOWN);
export { command };
/** The command wrapper of the pharmacy modules (product-bill.ts too): go-live gate, idempotency key, mapped refusals. */
const QTY = /^\d{1,10}(\.\d{1,4})?$/;
const qty = (q: string) => {
  if (!QTY.test(q)) throw new PharmacyError("ERR_INVALID_INPUT", "quantity");
  return q;
};

export type PrescriptionState = (typeof PRESCRIPTION_STATES)[number];
export type DispensingState = (typeof DISPENSING_STATES)[number];
export type LabelKind = (typeof LABEL_KINDS)[number];
export { CHECKS, type Check } from "./checks";

// ── Selection (DATA-20 subset) ─────────────────────────────────────────────────────────────────────────
// again: the patient buys more of an item than what is left of it in the plan (Beli Lagi); without it the database refuses that (0455, item_bought).
export type SelectionItem = { planItemId: string; quantity?: string; again?: boolean } | { catalogVersionId: string; quantity: string };
export async function confirmSelection(db: pg.ClientBase, key: string, visitId: string, s: { items: SelectionItem[]; guidingBcId?: string | null; closingBcId?: string | null; /** Tambah Pilihan (0615): onto the choice that stands, while it has no bill */ more?: true }) {
  const items: Json[] = s.items.map((i): Json => {
    if (!("planItemId" in i)) return { catalog_version_id: i.catalogVersionId, quantity: qty(i.quantity) };
    const x: Record<string, Json> = { plan_item_id: i.planItemId };
    if (i.quantity !== undefined) x.quantity = qty(i.quantity);
    if (i.again) x.again = true;
    return x;
  });
  const p: Record<string, Json> = { items };
  if (s.more) p.more = true;
  if (s.guidingBcId) p.guiding_bc_id = s.guidingBcId;
  if (s.closingBcId) p.closing_bc_id = s.closingBcId;
  const out = await command<string>(db, "selection_confirm", key, { visit_id: visitId, selection: p }, `select selection_confirm($1, $2, $3::jsonb) as r`, [key, visitId, JSON.stringify(p)]);
  return { selectionId: out.result, replayed: out.replayed };
}

// ── Recipe map and special list (pharmacist) ───────────────────────────────────────────────────────────
export async function mapRecipe(db: pg.ClientBase, key: string, versionId: string, row: number, m: { stockItemId: string; quantity: string }) {
  const p = { stock_item_id: m.stockItemId, quantity: qty(m.quantity) };
  const out = await command<string>(db, "recipe_map_set", key, { catalog_version_id: versionId, row, mapping: p }, `select recipe_map_set($1, $2, $3::jsonb) as r`, [versionId, row, JSON.stringify(p)]);
  return { mappingId: out.result, replayed: out.replayed };
}
export async function addSpecialItem(db: pg.ClientBase, key: string, catalogItemId: string, reason: string) {
  const out = await command<string>(db, "special_item_add", key, { catalog_item_id: catalogItemId, reason }, `select special_item_add($1, $2) as r`, [catalogItemId, reason]);
  return { id: out.result, replayed: out.replayed };
}
/** HYG-AUDIT-25: the pharmacist (APJ) retires a wrong special mark with a reason (the row and its history stay; re-addable). */
export async function retireSpecialItem(db: pg.ClientBase, key: string, catalogItemId: string, reason: string) {
  const out = await command<string>(db, "special_item_retire", key, { catalog_item_id: catalogItemId, reason }, `select special_item_retire($1, $2) as r`, [catalogItemId, reason]);
  return { id: out.result, replayed: out.replayed };
}

// ── Siapkan ────────────────────────────────────────────────────────────────────────────────────────────
/** A selected treatment's mapped recipe → a T-062 material request (the pharmacist then issues it with issueMaterials). */
export async function prepareMaterials(db: pg.ClientBase, key: string, selectionItemId: string, roomDepotId: string | null = null) {
  const out = await command<string>(db, "selection_prepare_materials", key, { selection_item_id: selectionItemId, room_depot_id: roomDepotId },
    `select selection_prepare_materials($1, $2, $3) as r`, [key, selectionItemId, roomDepotId]);
  return { requestId: out.result, replayed: out.replayed };
}
/** A product dispensing: depot chosen, FEFO coverable; no stock moves (CLIN-017). */
export async function prepareDispensing(db: pg.ClientBase, key: string, dispensingId: string, depotId: string | null = null) {
  const out = await command(db, "dispense_prepare", key, { dispensing_id: dispensingId, depot_id: depotId }, `select dispense_prepare($1, $2, $3) as r`, [key, dispensingId, depotId]);
  return { replayed: out.replayed };
}

// ── Serahkan ───────────────────────────────────────────────────────────────────────────────────────────
// The checks of the row (`checks_needed`): seven, or the four of a cosmetic without a prescription. A key left out is not sent.
/** P19: family or a carer may collect it; the name and what they are to the patient. GW-6: or a courier takes the paid parcel, with its number. */
export const RELATIONS = ["pasangan", "orang_tua", "anak", "keluarga", "pendamping", "kurir"] as const;
export type Receiver = { name: string; relation: (typeof RELATIONS)[number]; reference?: string | null };
export type HandOver = { checks: Partial<Record<Check, boolean>>; exceptionNote?: string | null; batches?: { batchId: string; quantity: string }[]; receiver?: Receiver | null };
export async function handOver(db: pg.ClientBase, key: string, dispensingId: string, h: HandOver) {
  const p: Record<string, Json> = { checks: Object.fromEntries(CHECKS.filter((c) => h.checks[c] !== undefined).map((c) => [c, h.checks[c] === true])) };
  if (h.exceptionNote) p.exception_note = h.exceptionNote;
  if (h.receiver) p.receiver = { name: h.receiver.name, relation: h.receiver.relation, ...(h.receiver.reference ? { reference: h.receiver.reference } : {}) };
  if (h.batches) p.batches = h.batches.map((b) => ({ batch_id: b.batchId, quantity: qty(b.quantity) }));
  const out = await command(db, "dispense_hand_over", key, { dispensing_id: dispensingId, handover: p }, `select dispense_hand_over($1, $2, $3::jsonb) as r`, [key, dispensingId, JSON.stringify(p)]);
  return { replayed: out.replayed };
}
export async function cancelDispensing(db: pg.ClientBase, key: string, dispensingId: string, reason: string) {
  const out = await command(db, "dispense_cancel", key, { dispensing_id: dispensingId, reason }, `select dispense_cancel($1, $2) as r`, [dispensingId, reason]);
  return { replayed: out.replayed };
}
export async function printLabel(db: pg.ClientBase, key: string, dispensingId: string) {
  const out = await command<string>(db, "label_print", key, { dispensing_id: dispensingId }, `select label_print($1) as r`, [dispensingId]);
  return { kind: out.result as LabelKind, replayed: out.replayed };
}

/** 0557: "Dioles atau diminum?" for what waits without the doctor's answer; the label is not printed before it. */
export async function setDispensingUse(db: pg.ClientBase, key: string, dispensingId: string, external: boolean) {
  const out = await command(db, "dispensing_use_set", key, { dispensing_id: dispensingId, external }, `select dispensing_use_set($1, $2) as r`, [dispensingId, external]);
  return { replayed: out.replayed };
}

// ── Prescription (doctor; the UX-8 Resep panel is an open UI item) ─────────────────────────────────────
export async function createPrescription(db: pg.ClientBase, key: string, visitId: string, o: { isAcute?: boolean } = {}) {
  const p: Record<string, Json> = o.isAcute !== undefined ? { is_acute: o.isAcute } : {};
  const out = await command<string>(db, "prescription_create", key, { visit_id: visitId, prescription: p }, `select prescription_create($1, $2, $3::jsonb) as r`, [key, visitId, JSON.stringify(p)]);
  return { prescriptionId: out.result, replayed: out.replayed };
}
/** P17: the weight on a draft, one decimal; null takes it off. */
export async function setPrescriptionWeight(db: pg.ClientBase, key: string, prescriptionId: string, weightKg: string | null) {
  const out = await command(db, "prescription_weight_set", key, { prescription_id: prescriptionId, weight: weightKg }, `select prescription_weight_set($1, $2, $3) as r`, [key, prescriptionId, weightKg]);
  return { replayed: out.replayed };
}
/** `externalUse`: required for all but a cosmetic, which is always for external use (0557). */
export type RxItem = { catalogVersionId: string; quantity: string; signa: string; kfaCode?: string | null; externalUse?: boolean; repeats?: number; supplyDays?: number | null };
export async function addPrescriptionItem(db: pg.ClientBase, key: string, prescriptionId: string, i: RxItem) {
  const p: Record<string, Json> = { catalog_version_id: i.catalogVersionId, quantity: qty(i.quantity), signa: i.signa };
  if (i.kfaCode) p.kfa_code = i.kfaCode;
  if (i.externalUse !== undefined) p.external_use = i.externalUse;
  if (i.repeats) p.repeats = i.repeats;
  if (i.supplyDays != null) p.supply_days = i.supplyDays;
  const out = await command<string>(db, "prescription_item_add", key, { prescription_id: prescriptionId, item: p }, `select prescription_item_add($1, $2, $3::jsonb) as r`, [key, prescriptionId, JSON.stringify(p)]);
  return { itemId: out.result, replayed: out.replayed };
}
/** The answer on a copied line of the draft. */
export async function setPrescriptionItemUse(db: pg.ClientBase, key: string, prescriptionId: string, itemId: string, external: boolean) {
  const out = await command(db, "prescription_item_use_set", key, { prescription_id: prescriptionId, item_id: itemId, external }, `select prescription_item_use_set($1, $2, $3) as r`, [prescriptionId, itemId, external]);
  return { replayed: out.replayed };
}
export async function removePrescriptionItem(db: pg.ClientBase, key: string, prescriptionId: string, itemId: string) {
  const out = await command(db, "prescription_item_remove", key, { prescription_id: prescriptionId, item_id: itemId }, `select prescription_item_remove($1, $2) as r`, [prescriptionId, itemId]);
  return { replayed: out.replayed };
}
export async function signPrescription(db: pg.ClientBase, key: string, prescriptionId: string, stepUp: StepUp) {
  if (!(await verifyStepUp(db, stepUp))) throw new PharmacyError("ERR_FORBIDDEN", "step_up_required");
  const out = await command(db, "prescription_sign", key, { prescription_id: prescriptionId }, `select prescription_sign($1) as r`, [prescriptionId]);
  return { replayed: out.replayed };
}

// ── Readers ─────────────────────────────────────────────────────────────────────────────────────────────
export type Blocker = "prescription_unsigned" | "prescription_expired" | "payment_unpaid" | "refund_pending" | "refunded" | "special_item" | "stock_unavailable"
  | "no_recipe" | "recipe_unmapped" | "room_depot_missing"
  // 0232 (P03): the bill of this one product: front office marked it, no bill line, a line for part of the units
  | "not_taken" | "not_billed" | "partly_billed"
  // 0253 (P17): the group of the product, its missing number, a batch that ends before the medicine does, a medicine still to be made
  | "needs_prescription" | "product_incomplete" | "batch_too_short" | "not_compounded";
export type ProductGroup = "prescription" | "otc" | "cosmetic" | "device" | "compounded";
/** 0328 (P1): the class its registration number stands for. */
export type ProductClass = "keras" | "bebas" | "bebas_terbatas" | "suplemen" | "bahan_alam" | "kosmetik" | "alkes";
export type Compounding = {
  batch_no: string; use_by: string; storage: "ruang" | "sejuk" | "dingin"; at: string; by: string | null; quantity: number; hand_by: string;
  ingredients: { name: string; quantity: number; unit: string; batch_id?: string; batch_no?: string }[]; form?: string | null; use_by_reason?: string | null;
};
// A counter sale (T-072) has no visit: `visit_id` is then the invoice line (the grouping key), the patient may be
// unnamed ("Penjualan langsung", no MRN) and `checked_in_at` is the queue time.
export type PatientRef = { visit_id: string; patient_id: string | null; name: string; mrn: string | null; checked_in_at: string; payment: string };
export type ItemRef = { stock_item_id: string; name: string; code: string; unit: string };
export type BatchPick = { batch_id: string; batch_no: string; expiry: string; quantity: number };
export type DispensingRow = {
  id: string; state: DispensingState; source: "prescription" | "selection" | "counter"; declined: { units: number; cause: "not_taken" | "refunded" } | null; release: "safety" | "complaint" | null; patient: PatientRef; item: ItemRef; quantity: number; external_use: boolean; /** 0557: nobody said yet whether it is swallowed; `use_own`: the pharmacist said it and may correct it */ use_open?: boolean; use_own?: boolean;
  queued_at: string; prepared_at: string | null; handed_at: string | null; depot: { id: string; name: string; kind: string } | null;
  suggestion: BatchPick[] | null; blocker: Blocker | null; label: { kind: LabelKind; print_count: number; last_printed_at: string } | null;
  has_visit?: boolean; pickup?: "rest" | "repeat" | null; part: number; supply_days: number | null; days_needed: boolean; group: ProductGroup | null; checks_needed: Check[]; compounded: boolean;
};
export type TreatmentPrep = {
  selection_item_id: string; patient: PatientRef; name: string; catalog_version_id: string; quantity: number;
  room_depot: { id: string; name: string } | null; request: { id: string; state: string } | null;
  lines: { row_index: number; material: string; recipe_qty: number; recipe_unit: string; item: ItemRef | null; quantity: number | null }[];
  blocker: Blocker | null;
};
export type PrepList = {
  now: string; branch_name: string; treatments: TreatmentPrep[]; products: DispensingRow[];
  unsigned: { prescription_id: string; patient: PatientRef; prescriber: string; items: number; blocker: "prescription_unsigned" }[];
  stock_items: ItemRef[]; depots: { id: string; name: string; kind: string }[];
};
export type HandoverList = { now: string; branch_name: string; prepared: DispensingRow[]; handed_today: DispensingRow[] };
export type DispensingDetail = DispensingRow & {
  birth_date: string | null; cautions: { fact_id: string; value: string; provenance: string }[];
  allergy_history: "never" | "unknown" | "asked"; // 0221: whether anyone ever got an answer
  // 0328: `sipa` null = fine; "own" the reader, "branch" nobody has a SIPA here today. From the start date (`sipa_stops`) the hand-over is refused.
  class: ProductClass | null; sipa: "own" | "branch" | null; sipa_stops: boolean; receiver: Receiver | null; /** GW-6: today's parcel of the same patient */ parcel?: Receiver | null;
  prescription: { id: string; state: PrescriptionState; is_acute: boolean; signed_at: string | null; valid_until: string | null; prescriber: string; signa: string; kfa_code: string | null;
    item_id: string; quantity: number; repeats: number; supply_days: number | null; handed: number } | null;
  compounding: Compounding | null; compounding_old: boolean; splits: { at: string; before: number; now: number; paid: boolean }[];
  checks: Partial<Record<Check, boolean>> | null; exception_note: string | null; cancel_reason: string | null; handed_by: string | null; batches: BatchPick[];
};
export type Prescription = {
  weight_kg: number | null; measured_kg: number | null; age: number | null; // P17 (0330)
  id: string; state: PrescriptionState; is_acute: boolean; created_at: string; signed_at: string | null; valid_until: string | null; valid_days: number | null; patient: PatientRef; prescriber: string;
  items: { id: string; item: ItemRef; signa: string; kfa_code: string | null; quantity: number; external_use: boolean; use_open?: boolean; /** of the catalogue */ version?: string; repeats: number; supply_days: number | null; handed: number; dispensing: { id: string; state: DispensingState } | null }[];
};
type Through = { through?: string; through_batch?: string; unit?: string };
export type RecallTrace = {
  batch_id: string; batch_no: string; expiry: string; state: string; item: ItemRef;
  // `through` (GF-10): reached in something made from this batch; the quantity is of that, in `unit`
  dispensed: ({ dispensing_id: string; patient: PatientRef; quantity: number; handed_at: string } & Through)[];
  // GAP-11 (0178): reached in a treatment room — consumed from this batch, used as a bulk estimate (no batch recorded), or issued
  // and not yet consumed; `returned` is what came back from the room (issued rows only).
  room: ({ request_id: string; patient: PatientRef; quantity: number; returned: number; at: string; basis: "consumed" | "estimated" | "issued" } & Through)[];
  made: { batch_id: string; batch_no: string; name: string; unit: string; branch: string; here: boolean; left: number }[];
  holds: { from: string; to: string; reason: string; at: string }[];
};
export const read = async <T>(db: pg.ClientBase, sql: string, args: unknown[]): Promise<T> => (await call(() => db.query(sql, args))).rows[0].r as T;
export const prepList = (db: pg.ClientBase) => read<PrepList>(db, `select pharmacy_prep_list() as r`, []);
/** The medicines of prescriptions a doctor has not signed yet, by prescription. The policies of both tables decide who reads a name: the pharmacist, doctor and facility head of that branch. The records officer reads the prescription but not the catalogue, so no name. */
export const unsignedNames = async (db: pg.ClientBase, ids: string[]): Promise<Record<string, string[]>> => ids.length === 0 ? {} : Object.fromEntries((await db.query<{ id: string; names: string[] }>(
  `select i.prescription_id as id, array_agg(v.name order by i.added_at, i.id) as names from prescription_items i join catalog_versions v on v.tenant_id = i.tenant_id and v.id = i.catalog_version_id
    where i.prescription_id = any($1::uuid[]) and i.removed_at is null group by 1`, [ids])).rows.map((r) => [r.id, r.names]));
export const handoverList = (db: pg.ClientBase) => read<HandoverList>(db, `select pharmacy_handover_list() as r`, []);
// ── Panggil ke Apotek (GW-6): who has something ready and a number of today ──
export type CallList = { rooms: { id: string; name: string }[]; tickets: { visit_id: string; number: string; called_at: string | null }[] };
export const pharmacyCallList = (db: pg.ClientBase) => read<CallList>(db, `select pharmacy_call_list() as r`, []);
export const callToPharmacy = (db: pg.ClientBase, key: string, visitId: string, roomId: string) =>
  command<null>(db, "pharmacy_call", key, { visit_id: visitId, room_id: roomId }, `select pharmacy_call($1, $2) as r`, [visitId, roomId]);
export const getDispensing = (db: pg.ClientBase, id: string) => read<DispensingDetail>(db, `select pharmacy_dispensing_get($1) as r`, [id]);
export const getPrescription = (db: pg.ClientBase, id: string) => read<Prescription>(db, `select prescription_get($1) as r`, [id]);
/** By catalogue version: whether it is a cosmetic, and the last answer to "Dioles atau diminum?" (true: external). */
export type RxUses = Record<string, { cosmetic: boolean; last: boolean | null }>;
export const rxUses = (db: pg.ClientBase) => read<RxUses>(db, `select rx_uses() as r`, []);
export const recallTrace = (db: pg.ClientBase, batchId: string) => read<RecallTrace>(db, `select pharmacy_recall_trace($1) as r`, [batchId]);
