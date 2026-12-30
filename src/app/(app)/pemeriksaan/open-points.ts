// What stands between a signed examination and the start of its treatments (GAPS N05.2). Pure: the codes are the room's (treatment_open_points, 0248).
import type { OpenPoints } from "../../../modules/treatment/open-points";

const CONSENT = new Set(["consent_missing", "consent_mismatch", "contraindication_unresolved"]);
const PAYMENT = new Set(["payment_unpaid", "refund_pending", "refunded"]);
// `refused`: what the patient does not want; it is not done, so it holds nothing else back and is not something still missing.
export type StartState = { ready: boolean; refused: string[]; held: string[]; consent: boolean; choice: boolean; payment: boolean; items: { id: string; name: string; codes: string[] }[] };
// `held` (0310): the plan items the doctor holds back; they are not done either.
// `choice`: record-text.ts withChoice (a bill that waits because the patient's choice was never sent).
export function openPoints(d: OpenPoints, choice: (codes: string[], steps: OpenPoints["steps"], addition?: boolean) => string[], held: string[] = [], additions: ReadonlySet<string> = new Set()): StartState {
  const no = (i: OpenPoints["items"][number]) => i.blockers.includes("consent_refused");
  const stopped = (i: OpenPoints["items"][number]) => !no(i) && held.includes(i.plan_item_id);
  const items = d.items.filter((i) => !no(i) && !stopped(i)).map((i) => ({ id: i.plan_item_id, name: i.name, codes: choice(i.blockers, d.steps, additions.has(i.plan_item_id)) }))
    .filter((i) => !i.codes.includes("not_chosen")); // planned, but the patient did not take it today
  const has = (f: (c: string) => boolean) => items.some((i) => i.codes.some(f));
  return { refused: d.items.filter(no).map((i) => i.name), held: d.items.filter(stopped).map((i) => i.name), ready: items.length > 0 && items.every((i) => i.codes.length === 0), consent: has((c) => CONSENT.has(c)), choice: has((c) => c === "selection_missing"), payment: has((c) => PAYMENT.has(c)), items };
}
