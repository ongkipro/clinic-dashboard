// A page logs every time it is drawn again, so one consultation writes the same "Membuka …" row many times and hides the changes. The log keeps
// every row (hash chain); this list shows the same person opening the same thing within a quarter of an hour once, with how often. A list has no single
// object, and the auditor is not shown which object it was: there the same kind of reading by the same person counts as the same thing.
import type { AuditRow } from "../../../modules/audit/audit";

const GAP = 15 * 60_000;
export type Collapsed = { r: AuditRow; times: number; since: string };
/** Newest first, as the log hands them over. Only successful reads without a reason are joined: a change, a refusal and a break-glass always stand alone. */
export function collapseReads(rows: readonly AuditRow[]): Collapsed[] {
  const out: Collapsed[] = [];
  const open = new Map<string, Collapsed>();
  for (const r of rows) {
    const read = r.action === "clinical_read" && r.outcome === "success" && !r.reason && !r.vendorSessionId;
    const key = read ? [r.staffId, r.actingRole, r.reasonCode, r.objectKind, r.objectId ?? ""].join("|") : null;
    const seen = key ? open.get(key) : undefined;
    if (seen && Date.parse(seen.since) - Date.parse(r.at) <= GAP) {
      seen.times += 1;
      seen.since = r.at;
      continue;
    }
    const one = { r, times: 1, since: r.at };
    out.push(one);
    if (key) open.set(key, one);
  }
  return out;
}
