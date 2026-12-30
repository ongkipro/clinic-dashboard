// Siapkan & Serahkan data (UX-10, PR-18; T-065). The database decides what the pharmacist reads: the active
// branch's prep list, handover list and one dispensing. Other roles get the permission state (the front office sees
// the dispensing step on VisitTrack only).
import "server-only";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { onItsWay, onOrder } from "../../../modules/inventory/alerts/alerts";
import { issuedToday, type IssuedToday } from "../../../modules/inventory/materials/issued";
import { issueQueue, type MaterialRequest } from "../../../modules/inventory/materials/materials";
import { openRefills, type Refill } from "../../../modules/inventory/rooms";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type PrescriptionCopy, prescriptionCopy } from "../../../modules/pharmacy/copy";
import { type Blocker, type CallList, type DispensingDetail, type DispensingRow, getDispensing, handoverList, type HandoverList, pharmacyCallList, prepList, type PrepList, type Receiver, unsignedNames } from "../../../modules/pharmacy/pharmacy";
import { releaseOptions, type ReleaseOptions } from "../../../modules/pharmacy/product-bill";
import { amount } from "../ruang/sisa/labels";
import { orderedText } from "../stok/labels";
import { keepOpen } from "../../../modules/inventory/samples";
import { type LabelHead, type LabelText, labelText } from "./label-text";
import { READERS } from "./labels";
import { byLockOrder, samePatient, waitsFor } from "./together";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };

async function context(roles: ReadonlySet<string> = READERS) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !roles.has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" as const };
  return { kind: "ok" as const, c };
}

// HYG-AUDIT-22: the open material requests of the branch (Ruang "Bahan Tambahan" included) from the pharmacist's issue
// queue (material_issue_queue), so every request reaches the pharmacist.
export type PrepData = Base | { kind: "ok"; ctx: RenderedContext; list: PrepList; /** medicine names by unsigned prescription */ unsigned: Record<string, string[]>; requests: MaterialRequest[]; refills: Refill[]; issued: IssuedToday[]; /** per item without stock: what is on its way (GF-1) */ coming: Record<string, string> };
export async function loadPrep(): Promise<PrepData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => {
    const list = await prepList(db);
    return { kind: "ok" as const, ctx: renderedContext(x.c), list, unsigned: await unsignedNames(db, list.unsigned.map((u) => u.prescription_id)), requests: (await issueQueue(db)).to_issue, refills: await openRefills(db), issued: await issuedToday(db), coming: await comingFor(db, x.c.activeBranchId!, list.products) };
  });
}

async function comingFor(db: Db, branch: string, rows: DispensingRow[]) {
  const short = new Map(rows.filter((r) => r.blocker === "stock_unavailable").map((r) => [r.item.stock_item_id, r.item.unit]));
  if (short.size === 0) return {};
  const [orders, sent] = [await onOrder(db, branch), await onItsWay(db, branch)];
  return Object.fromEntries([...short].map(([id, unit]) => [id, [orderedText(orders.filter((o) => o.item_id === id), unit),
    ...sent.filter((t) => t.item_id === id).map((t) => `Dikirim dari ${t.from}: ${amount(t.quantity, unit)}, belum diterima`)].filter(Boolean).join(". ")]));
}

export type HandoverData = Base | { kind: "ok"; ctx: RenderedContext; list: HandoverList; calls: CallList };
export async function loadHandover(): Promise<HandoverData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(x.c), list: await handoverList(db), calls: await pharmacyCallList(db) }));
}

// The head of the printed label (etiket) and how a ready product is kept, from its stock item (GW-3).
type Storage = "ruang" | "sejuk" | "dingin";
const labelHead = async (db: Db, c: { activeBranchId?: string; staffId: string }) => (await db.query<LabelHead>(`select (select n.brand from clinic_names() n) as clinic, b.name as branch, b.address, b.timezone, (select s.display_name from staff s where s.id = $2) as pharmacist
  from branches b where b.id = $1`, [c.activeBranchId, c.staffId])).rows[0];
const storageOf = async (db: Db, items: string[]) => new Map((await db.query<{ id: string; storage: Storage | null }>(`select id, storage from stock_items where id = any($1::uuid[])`, [items])).rows.map((x) => [x.id, x.storage]));
// `others`: what else waits for the same patient, so one hand-over leads to the next. `depots`: only while it waits to be prepared, for Siapkan on the page itself.
export type DetailData = Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; d: DispensingDetail; release: ReleaseOptions | null; depots: PrepList["depots"];
  others: DispensingRow[]; label: LabelHead; storage: Storage | null; /** months it keeps once opened */ opened: number | null };
export async function loadDispensing(id: string): Promise<DetailData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => {
      const d = await getDispensing(db, id);
      // P03: only a medicine that waits for its money can be let go before it is paid (the read is audited, so it is not made for the others).
      const waits = !!d.prescription && d.release === null && ["not_billed", "partly_billed", "payment_unpaid"].includes(d.blocker ?? "") && (d.state === "queued" || d.state === "prepared");
      const prep = await prepList(db);
      const ready = (await handoverList(db)).prepared;
      return { kind: "ok" as const, ctx: renderedContext(x.c), d, release: waits ? await releaseOptions(db, id) : null, depots: d.state === "queued" ? prep.depots : [],
        others: [...ready, ...prep.products].filter((o) => o.id !== id && samePatient(d)(o)), label: await labelHead(db, x.c), storage: (await storageOf(db, [d.item.stock_item_id])).get(d.item.stock_item_id) ?? null, opened: (await keepOpen(db, [d.item.stock_item_id])).get(d.item.stock_item_id) ?? null };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}

// Cetak Etiket (GW-3): what this patient still takes home, each with the text of its label. Every one is read as a dispensing, so its read is audited.
export type LabelItem = { text: LabelText; name: string; printed: number; blocker: Blocker | null; /** "Dioles atau diminum?" is not answered (0557) */ asks?: boolean };
export type LabelData = Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; patient: string; items: LabelItem[] };
export async function loadLabels(id: string): Promise<LabelData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => {
      const first = await getDispensing(db, id);
      if (first.state === "handed" || first.state === "cancelled") return { kind: "redirect" as const, to: `/apotek/serahkan/${id}` };
      const rows = [...(await handoverList(db)).prepared, ...(await prepList(db)).products].filter((o) => o.id !== id && samePatient(first)(o));
      const all = [first];
      for (const o of rows) all.push(await getDispensing(db, o.id));
      const ids = all.map((d) => d.item.stock_item_id), [head, storage, opened] = [await labelHead(db, x.c), await storageOf(db, ids), await keepOpen(db, ids)];
      return { kind: "ok" as const, ctx: renderedContext(x.c), patient: first.patient.name, items: all.map((d) => ({
        text: labelText(d, head, storage.get(d.item.stock_item_id), opened.get(d.item.stock_item_id)), name: `${d.item.name} · ${amount(Number(d.quantity), d.item.unit)}`, printed: d.label?.print_count ?? 0, blocker: d.blocker, asks: !!d.use_open })) };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}

// Serahkan Semua: every open item of the same patient, split into those ready to hand over together (sorted by stock item and id
// so concurrent pharmacists lock in the same order) and those that still wait for something. Each item is read with getDispensing
// (audited). If `id` is already handed or cancelled, the page stays mounted with what is left so Announcement can report what left.
export type TogetherReady = { d: DispensingDetail; storage: Storage | null; opened: number | null };
export type TogetherRest = { d: DispensingDetail; reason: string };
export type TogetherData = Base | { kind: "not-found" } | {
  kind: "ok"; ctx: RenderedContext; first: DispensingDetail; hasVisit: boolean; ready: TogetherReady[]; rest: TogetherRest[]; parcel: Receiver | null;
};
export async function loadTogether(id: string): Promise<TogetherData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => {
      const first = await getDispensing(db, id);
      const seen = new Set<string>([id]);
      const others = [...(await handoverList(db)).prepared, ...(await prepList(db)).products].filter((o) => {
        if (seen.has(o.id) || !samePatient(first)(o)) return false;
        seen.add(o.id);
        return true;
      });
      const open = first.state === "handed" || first.state === "cancelled" ? [] : [first];
      for (const o of others) open.push(await getDispensing(db, o.id));
      const readyDetails: DispensingDetail[] = [];
      const rest: TogetherRest[] = [];
      for (const d of open) {
        const reason = waitsFor(d);
        if (reason === null) readyDetails.push(d);
        else rest.push({ d, reason });
      }
      readyDetails.sort(byLockOrder);
      const ids = readyDetails.map((d) => d.item.stock_item_id);
      const [storage, opened] = ids.length > 0 ? [await storageOf(db, ids), await keepOpen(db, ids)] : [new Map<string, Storage | null>(), new Map<string, number | null>()];
      const ready: TogetherReady[] = readyDetails.map((d) => ({
        d, storage: storage.get(d.item.stock_item_id) ?? null, opened: opened.get(d.item.stock_item_id) ?? null,
      }));
      return {
        kind: "ok" as const, ctx: renderedContext(x.c), first, hasVisit: first.has_visit ?? first.source !== "counter",
        ready, rest, parcel: readyDetails[0]?.parcel ?? null,
      };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}

// Salinan Resep (N08): every read is written to the audit log by the database, so only the page itself loads it, never a prefetch.
export type CopyData = Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; copy: PrescriptionCopy };
/** `doctor`: the print of the doctor who wrote it (P18). */
export async function loadCopy(id: string, by: "pharmacist" | "doctor" = "pharmacist"): Promise<CopyData> {
  const x = await context(new Set([by]));
  if (x.kind !== "ok") return x;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return { kind: "ok", ctx: renderedContext(x.c), copy: await withTenantContext(await appPool(), x.c, (db) => prescriptionCopy(db, id)) };
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
