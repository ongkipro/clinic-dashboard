// The figures of the open receivables and their ages: above the list, or beside it while no receivable is open (ListRecord). Ages per SET-41.
import { KpiRow } from "../../../components/templates/templates";
import type { ReceivableRow } from "../../../modules/cashier/receivables/receivables";
import { rp } from "./frame";

export const BUCKETS = ["0-30", "31-60", "61-90", ">90"] as const;
export const bucketHref = (q: Record<string, string>) => `/piutang?${new URLSearchParams({ lihat: "piutang", ...q })}`;
export const left = (rows: ReceivableRow[]) => rp(rows.reduce((s, r) => s + r.open, 0));

export function PiutangFigures({ rows }: { rows: ReceivableRow[] }) {
  const open = rows.filter((r) => r.state === "open");
  const kpi = (label: string, of: ReceivableRow[]) => ({ label, value: left(of), basis: `${of.length} piutang belum lunas` });
  return <KpiRow items={[kpi("Total belum lunas", open), kpi("Lebih dari 30 hari", open.filter((r) => r.bucket !== "0-30")), kpi("Lebih dari 90 hari", open.filter((r) => r.bucket === ">90"))]} />;
}
