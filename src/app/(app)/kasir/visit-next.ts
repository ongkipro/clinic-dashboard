// What a visit still needs after its bill (N01, one path: Tagih, bill, receipt, Tutup Kunjungan). Read inside the page's own transaction, for the
// roles that see Hari Ini (visits_today); for the others, and for a visit that is not on today's board, null: the pages then show no next step.
import type { Db } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { visitAdditions, type VisitAdditions } from "../../../modules/cashier/additions/additions";
import { type KasirQueue, kasirQueue, kasirVisitLines } from "../../../modules/cashier/kasir/kasir";
import { arrivalFactsOrNull, type CloseBlocker, closeBlocker, today, type Visit } from "../../../modules/visits/visits";
import { firstRows } from "./visit-lines";

const BOARD = new Set(["owner", "manager", "fo_cashier"]);
export type VisitNextState = {
  id: string; patientId: string; label: string; step: "closed" | "choice" | "package" | "bill" | "product" | "treatment" | "blocked" | "close"; blocker: CloseBlocker | null;
  sale?: string; // step "package": Jual Paket with the package and its BC filled in
};

// In order: a choice without its bill (the patient decided to buy after the consultation fee was billed), then the additions still to bill come before the treatment, and a paid treatment that has not been done comes before closing. visit_close
// itself accepts such a visit (the patient may go home and use it later), so Hari Ini keeps that way; here it is not offered as the next step.
export function nextOf(v: Pick<Visit, "closedAt" | "payment" | "dispensing" | "treatment">, services: number, additions: Pick<VisitAdditions["additions"][number], "counted" | "invoice_line_id" | "paid" | "session" | "free">[], unbilledChoice = false, unbilledProduct = false, unsoldPackage = false): Pick<VisitNextState, "step" | "blocker"> {
  if (v.closedAt) return { step: "closed", blocker: null };
  if (unbilledChoice) return { step: "choice", blocker: null };
  if (unsoldPackage) return { step: "package", blocker: null }; // the patient is still at the desk; it has a bill of its own
  const unbilled = additions.filter((a) => !a.invoice_line_id && !a.session && !a.free);
  if (unbilled.length > 0) return { step: "bill", blocker: unbilled.some((a) => a.counted) ? "unbilled_addition" : null };
  if (unbilledProduct) return { step: "product", blocker: null }; // P03: the apotek waits for its bill, so this comes before "obat belum diserahkan"
  const blocker = closeBlocker(v);
  if (blocker === "unpaid_bill" || blocker === "pending_dispensing") return { step: "blocked", blocker };
  if (v.treatment === "in_progress" || v.treatment === "blocked" || (services > 0 && v.treatment === "not_started") || additions.some((a) => !a.counted && (a.paid || a.session || a.free))) return { step: "treatment", blocker };
  return { step: "close", blocker: null };
}

// Jual Paket for a package the patient chose with the BC: the form opens with both filled in.
export const packageSale = (r: KasirQueue["packages"][number]) => `/kasir/paket-saldo/${r.patient!.id}?${new URLSearchParams({ paket: r.item_id, bc: r.bc_id })}#jual`;

export async function visitNext(db: Db, role: string, visitId: string, branchId: string): Promise<VisitNextState | null> {
  if (!BOARD.has(role)) return null;
  await db.query("savepoint visit_next");
  try {
    const v = (await today(db, branchId)).visits.find((x) => x.id === visitId);
    const bill = v && !v.closedAt ? await kasirVisitLines(db, visitId) : null;
    const lines = bill?.lines ?? [];
    // what the bill of the choice would hold; a chosen product that went on a bill of its own is no part of it
    const choice = bill && !bill.issued ? firstRows({ lines, products: bill.products.filter((p) => p.source === "selection") }) : [];
    const chosen = v && !v.closedAt ? ((await kasirQueue(db, branchId)).packages ?? []).find((x) => x.visit_id === visitId && x.patient) : undefined;
    const additions = v && !v.closedAt ? (await visitAdditions(db, visitId)).additions : [];
    await db.query("release savepoint visit_next");
    if (!v) return null;
    return { id: v.id, patientId: v.patientId, label: v.patientName, ...nextOf(v, lines.filter((l) => l.kind === "service" && !l.dropped).length, additions, choice.length > 0, !!bill?.products?.some((p) => p.state === "unbilled"), !!chosen), sale: chosen && packageSale(chosen) };
  } catch (e) {
    await db.query("rollback to savepoint visit_next");
    if (e instanceof CommandError) return null;
    throw e;
  }
}

// The same for a package bill: the open visit of its patient at this branch, and whether a session is reserved for it already.
export async function saleVisitNext(db: Db, role: string, patientId: string, branchId: string): Promise<(VisitNextState & { reserved: boolean }) | null> {
  if (!BOARD.has(role)) return null;
  const facts = (await arrivalFactsOrNull(db, branchId))?.visits ?? {};
  for (const [id, f] of Object.entries(facts)) {
    if (f.patientId !== patientId) continue;
    const next = await visitNext(db, role, id, branchId);
    if (!next || next.step === "closed") continue;
    const reserved = f.package === "reserved";
    // a session held for this visit is still to be done: the treatment comes before closing (Pakai Hari Ini)
    return { ...next, ...(reserved && next.step === "close" ? { step: "treatment" as const } : {}), reserved };
  }
  return null;
}
