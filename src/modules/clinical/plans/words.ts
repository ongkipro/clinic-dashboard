// A plan until it is done (CF-4): the next step, the day of a stage, what falls too close, and the words of the plan sheet. Pure, for server and browser.
import { restOf, stageNow } from "../exam/plan-state";
import { parseQtyId } from "../../import/sheet";
import type { Plan, PlanItem } from "../exam/exam";

export type PlanExtra = {
  from: string; branch: string; stage_weeks?: Record<string, number>; /** days between the sessions of an item */ session_days?: Record<string, number>; expected_result?: string; think_until?: string; silent?: string[]; min_days?: Record<string, number>;
};
export type Goals = { hope?: string; event_name?: string; event_on?: string; budget_month?: number; said_on: string };
export type PlanPart = Plan & { extra: PlanExtra };

const DAY = 86_400_000;
export const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const between = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
/** "23 Des 2026": on a screen. longDay is for paper, letters and pictures. */
export const shortDay = (day: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
export const longDay = (day: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
export const rupiah = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;

export const stagesOf = (p: { items: { stage: number }[] }) => [...new Set(p.items.map((i) => i.stage))].sort((a, b) => a - b);
/** The day a stage begins, when the doctor gave it a week. */
export const stageDay = (x: PlanExtra, stage: number): string | null => (x.stage_weeks?.[stage] === undefined ? null : plusDays(x.from, 7 * x.stage_weeks[stage]));

/** The first stage with something left to give; items refused, held or silenced are not proposed. */
export function nextStep(p: PlanPart): { stage: number; day: string | null; items: PlanItem[] } | null {
  const open = p.items.filter((i) => !p.extra.silent?.includes(i.id) && i.kind !== "package");
  const stage = stageNow(open);
  if (!Number.isFinite(stage)) return null;
  return { stage, day: stageDay(p.extra, stage), items: open.filter((i) => i.stage === stage && !i.refused && !i.held && (i.state?.done ?? 0) < i.qty) };
}

export type Booked = { item_id: string; starts_at: string; on: string; branch: string };
/** `late`: its day has passed and nothing is booked. `on` null: the doctor gave no time and the clinic no distance. */
export type PlanSession = { key: string; name: string; stage: number; n: number; of: number; state: "done" | "booked" | "planned" | "late"; on: string | null; at?: string };
/** Every session of the plan, given, booked or still to come. A planned day is an estimate: the week of its stage, or the distance after the session before it, whichever is later. */
export function planSessions(p: PlanPart, given: Record<string, string[]>, booked: Booked[], today: string): PlanSession[] {
  const free = [...booked];
  const out: PlanSession[] = [];
  for (const i of [...p.items].filter((x) => x.kind === "service").sort((a, b) => a.stage - b.stage)) {
    const of = i.once ? i.qty : 1; // toxin, filler and threads go in at one visit, whatever the amount
    const done = i.once ? Math.min(of, i.state?.done ?? 0) : Number((i.state?.done ?? 0) > 0);
    const off = i.refused || i.held || p.extra.silent?.includes(i.id);
    const gap = p.extra.session_days?.[i.id] ?? p.extra.min_days?.[i.id];
    let before: string | null = null;
    for (let n = 1; n <= of; n++) {
      const row = { key: `${i.id}-${n}`, name: i.name, stage: i.stage, n, of };
      if (n <= done) { before = given[i.id]?.[n - 1] ?? null; out.push({ ...row, state: "done", on: before }); continue; }
      if (off) break;
      const k = free.findIndex((b) => b.item_id === i.item_id);
      if (k >= 0) { const [b] = free.splice(k, 1); before = b.on; out.push({ ...row, state: "booked", on: b.on, at: b.starts_at }); continue; }
      const stage = stageDay(p.extra, i.stage);
      const after: string | null = n > 1 && before && gap ? plusDays(before, gap) : null;
      const on: string | null = n === 1 ? stage : after && stage && stage > after ? stage : after;
      out.push({ ...row, state: on && on < today ? "late" : "planned", on });
      before = on && on < today ? today : on; // what follows a late session moves with it
    }
  }
  return out;
}

/** What falls too close: a treatment before its own least number of days, or a stage in the two weeks before the day the patient wants to look good. */
export function tooClose(p: PlanPart, goals?: Goals | null): string[] {
  const out: string[] = [];
  const dated = stagesOf(p).flatMap((s) => { const day = stageDay(p.extra, s); return day ? [{ s, day }] : []; });
  for (const i of p.items) {
    const least = p.extra.min_days?.[i.id], days = p.extra.session_days?.[i.id];
    if (least && days && days < least && i.qty > 1) out.push(`${i.name}: jarak antar sesi ${days} hari. Jarak paling singkat ${least} hari.`);
  }
  for (const { s, day } of dated) {
    for (const i of p.items.filter((x) => x.stage === s && p.extra.min_days?.[x.id])) {
      const least = p.extra.min_days![i.id];
      const before = dated.filter((d) => d.s < s && p.items.some((x) => x.stage === d.s && x.item_id === i.item_id)).at(-1);
      if (before && between(before.day, day) < least) out.push(`Tahap ${s}: ${i.name} hanya ${between(before.day, day)} hari setelah tahap ${before.s}. Jarak paling singkat ${least} hari.`);
    }
    if (goals?.event_on) {
      const left = between(day, goals.event_on);
      if (left >= 0 && left < 14) out.push(`Tahap ${s} mulai ${left === 0 ? "di hari" : `${left} hari sebelum`} ${goals.event_name ?? "acara pasien"} (${longDay(goals.event_on)}). Kulit mungkin belum pulih.`);
    }
  }
  return out;
}

/** What is left to pay of a plan at today's branch price: null when a price is missing, never a sum that is too low. */
export function planTotal(p: PlanPart): number | null {
  let sum = 0;
  for (const i of sheetItems(p)) {
    if (restOf(i) === 0) continue;
    if (i.unit_price == null) return null;
    sum += restOf(i) * i.unit_price;
  }
  return sum;
}
/** The items the patient is told about on the sheet. */
export const sheetItems = (p: PlanPart) => p.items.filter((i) => !i.refused && !i.held && !p.extra.silent?.includes(i.id));
export const unitWord = (kind: string) => (kind === "service" ? "kali" : kind === "package" ? "paket" : "buah");

/** Lembar Rencana as text, for the patient's own chat. No condition, note or dose. */
export function planText(d: { clinic: string; branch: string; patient: string }, plans: PlanPart[], validUntil: string | null): string {
  const lines = [`Rencana perawatan ${d.patient}`, `${d.clinic}, ${d.branch}`];
  for (const p of plans) {
    lines.push("", p.title);
    for (const s of stagesOf({ items: sheetItems(p) })) {
      const day = stageDay(p.extra, s);
      lines.push(`Tahap ${s}${day ? `, mulai ${longDay(day)}` : ""}`);
      for (const i of sheetItems(p).filter((x) => x.stage === s)) lines.push(`- ${i.name}, ${i.qty} ${unitWord(i.kind)}${restOf(i) > 0 && restOf(i) < i.qty ? `, sisa ${restOf(i)} ${unitWord(i.kind)}` : ""}: ${restOf(i) === 0 ? "sudah dibayar" : i.unit_price == null ? "tanyakan harganya" : rupiah(restOf(i) * i.unit_price)}`);
    }
    const total = planTotal(p);
    lines.push(total === null ? "Total: ada harga yang belum tersedia, tanyakan ke klinik" : `Total yang belum dibayar: ${rupiah(total)}`);
  }
  lines.push("", validity(validUntil), "Boleh dipikir dulu, tidak harus diputuskan hari ini.");
  return lines.join("\n");
}
export const validity = (until: string | null) => (until ? `Harga ini berlaku sampai ${longDay(until)}.` : "Harga hari ini, dapat berubah.");

export function goalLines(g: Goals): string[] {
  return [g.hope && `Yang diharapkan: ${g.hope}`, g.event_on && `${g.event_name ?? "Acara"}: ${longDay(g.event_on)}`, g.budget_month && `Anggaran per bulan: ${rupiah(g.budget_month)}`].filter((x): x is string => !!x);
}

/** The price of one unit at this quantity: a package session pays one time (`unit_price` 0), more than one is billed whole at `full_price` (0638). */
export const priceAt = (r: { unit_price?: number | null; full_price?: number | null }, q: number) => (q !== 1 && r.full_price !== undefined ? r.full_price : r.unit_price);
/** The sum while ticking: null when nothing is ticked; `total` null when a price or a quantity cannot be counted, never a sum that is too low.
 *  `covered`: the price of what a package pays; it is not in `total`. `free`: the sessions of the service (item_id) no visit holds yet; each pays one ticked
 *  line of one time, as Kasir sets them aside. A line of more than one time is billed whole there, so no session counts for it (0638),
 *  and one that already costs nothing takes none. */
export function chosenTotal(rows: { id: string; qty: number | string; unit_price?: number | null; full_price?: number | null; item_id?: string; free?: number }[], f: FormData): { n: number; total: number | null; covered: number } | null {
  const chosen = new Set(f.getAll("item").map(String));
  const picked = rows.filter((r) => chosen.has(r.id));
  if (picked.length === 0) return null;
  let total: number | null = 0;
  let covered = 0;
  const used = new Map<string, number>();
  for (const r of picked) {
    const typed = String(f.get(`qty_${r.id}`) ?? "").trim();
    const q = Number(typed === "" ? String(r.qty) : parseQtyId(typed) ?? NaN);
    const own = r.item_id ?? r.id;
    const onFree = q === 1 && priceAt(r, q) !== 0 && (used.get(own) ?? 0) < (r.free ?? 0);
    if (onFree) used.set(own, (used.get(own) ?? 0) + 1);
    const price = onFree ? 0 : priceAt(r, q);
    if (q === 1 && price === 0) covered += (r.full_price ?? r.unit_price) || 0;
    total = total !== null && price != null && Number.isSafeInteger(q) && q > 0 ? total + price * q : null;
  }
  return { n: picked.length, total, covered };
}
