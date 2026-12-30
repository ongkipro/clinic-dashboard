// What the patient already has of each plan item (0455 plan_item_states), and what the two choice forms (Diskusi Pilihan of the BC, Kirim ke Kasir of the
// doctor) offer from it: only the rest is sold, only the stage the patient is in is ticked, and buying again is a choice of its own. No imports of server code.
export type ItemState = {
  done: number; // given (a treatment) or handed over (a product); a package: bought
  paid: number; // paid, still to be given
  chosen: number; // chosen on another open visit or billed and not paid yet
  rest: number; // still to be sold
  ready: boolean; // the treatment room would start it today as far as the money goes
  sessions: number; // free sessions of the patient's packages for this service
};
export type OffReason = "service_not_here" | "item_stopped" | "package_not_sold_now";
export const OFF_LABEL: Record<OffReason, string> = {
  service_not_here: "Belum tersedia di cabang ini",
  item_stopped: "Dihentikan di Stok",
  package_not_sold_now: "Tidak dijual",
};
export const OFF_HINT = "Layanan yang belum tersedia di cabang ini, produk yang dihentikan, dan paket yang tidak dijual lagi tidak ditampilkan.";
type Row = { id: string; stage: number; kind: string; qty: number; refused?: true; held?: true; rx?: true; once?: true; off?: OffReason; state?: ItemState };

export const restOf = (i: Pick<Row, "qty" | "state">) => (i.state ? i.state.rest : i.qty);
/** Every session or piece of it was given: it is history of the plan, not something to do, to advise on or to take out. */
export const given = (i: Pick<Row, "qty" | "state">) => (i.state?.done ?? 0) >= i.qty;
/** Something of it was chosen, paid or given before: more than the rest is sold only as "Beli Lagi". */
export const takenBefore = (i: Pick<Row, "qty" | "state">) => restOf(i) < i.qty;
export const sellable = (i: Row) => !i.refused && !i.held && !i.rx && (i.kind === "service" || i.kind === "product");
/** The first stage of the plan with something that is not given yet. */
export const stageNow = (items: Row[]) => Math.min(...items.filter((i) => sellable(i) && (i.state?.done ?? 0) < i.qty).map((i) => i.stage));
/** The quantity the choice form starts with: the rest, but one time of a course (0641) and when a package session can pay it, since a visit gives one time (0638). */
export const offeredNow = (i: Pick<Row, "kind" | "qty" | "state" | "once">, session = false) => (i.kind === "service" && (i.once || session || !!i.state?.sessions) ? 1 : restOf(i) || 1);
/** Ticked when the form opens: the rest of the present stage, unless a session of a package the patient has can pay it. */
export const tickedAtFirst = (i: Row, items: Row[]) => sellable(i) && !i.off && restOf(i) > 0 && i.stage === stageNow(items) && !(i.state?.sessions && i.kind === "service");

/** What is still to be sold first; the lines that could only be bought again stand under them. */
export const openFirst = <T extends Pick<Row, "qty" | "state">>(items: T[]) => [...items.filter((i) => restOf(i) > 0), ...items.filter((i) => restOf(i) <= 0)];

const n = (x: number, of: number) => (of > 1 ? ` ${x} dari ${of}` : "");
/** One line about what the patient has of it; null: nothing yet. */
export function stateText(i: Row): string | null {
  const s = i.state;
  if (!s) return null;
  const words = [
    s.done > 0 && `sudah ${i.kind === "product" ? "diserahkan" : i.kind === "package" ? "dibeli" : "dikerjakan"}${n(s.done, i.qty)}`,
    s.paid > 0 && `sudah dibayar${n(s.paid, i.qty)}`,
    s.chosen > 0 && `sudah dipilih, belum dibayar${n(s.chosen, i.qty)}`,
    s.rest > 0 && s.rest < i.qty && `sisa ${s.rest}`,
    s.rest > 0 && s.sessions > 0 && `ada ${s.sessions} sesi paket yang belum dipakai`,
  ].filter(Boolean);
  return words.length ? words.join(" · ") : null;
}
/** Paid on an earlier visit and still to be given, to be said before anything is sold. */
export const paidBefore = <T extends Row>(items: T[]) => items.filter((i) => i.kind === "service" && (i.state?.paid ?? 0) > 0 && !i.refused);

/** Every service and product of the plans is paid, given or billed: the choice form stays only for Beli Lagi. */
export const nothingLeft = (plans: { items: Row[] }[]) => {
  const offered = plans.flatMap((p) => p.items).filter(sellable);
  return offered.length > 0 && offered.every((i) => restOf(i) === 0);
};
export const NOTHING_LEFT = "Semua yang bisa dipilih di sini sudah dibayar, dikerjakan atau sedang ditagih. Tidak ada yang perlu dikirim ke Kasir, kecuali pasien membeli lagi.";
