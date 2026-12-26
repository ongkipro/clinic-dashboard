import type { Recap } from "../../../../modules/clinical/complaints/followed";
type Line = Recap["rows"][number];
export const batchText = (b: Line["batches"][number]) => `${b.item} batch ${b.batch_no}: ${b.complaints} keluhan`;
/** Complaints as a part of how often it was given that month. A complaint may be about a treatment of an earlier month, so there is no part above 100%. */
export const share = (r: Line) => (r.done > 0 && r.complaints <= r.done ? `${(Math.round((r.complaints / r.done) * 1000) / 10).toLocaleString("id-ID")}%` : "-");
