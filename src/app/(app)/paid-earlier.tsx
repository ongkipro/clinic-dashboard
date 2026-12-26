// A treatment of this visit that was paid on an earlier one (0622): a list for Kasir, so that it is not billed again, and one line on its card in Ruang Tindakan.
// A hint: when it cannot be read, the page stands without it.
import "server-only";
import { cache } from "react";
import { FormSection } from "../../components/templates/form-page";
import { StatusBadge } from "../../components/ui/status-badge";
import { withTenantContext } from "../../db/rls/context";
import { CommandError } from "../../lib/command";
import { logFailure } from "../../lib/log";
import { appPool, requestContext } from "../../modules/org/context/store";
import { type PaidEarlier, paidEarlier } from "../../modules/treatment/paid-earlier";
import { dayText } from "./lead/labels";

const read = cache(async (visit: string): Promise<PaidEarlier[]> => {
  const rc = await requestContext();
  if (rc.kind !== "ok") return [];
  return withTenantContext(await appPool(), rc.active.context, (db) => paidEarlier(db, visit)).catch((e: unknown) => {
    if (!(e instanceof CommandError)) logFailure("visit: reader failed", e, { reader: "visit_paid_earlier" });
    return [];
  });
});
const known = (p: PaidEarlier) => Boolean(p.day || p.receipt || p.bill);
// "25 Des 2026, kuitansi KW-…": the number is never broken over two lines.
const Proof = ({ p }: { p: PaidEarlier }) => (
  <>
    {p.day && dayText(p.day)}
    {p.day && (p.receipt || p.bill) && ", "}
    {(p.receipt || p.bill) && <span className="whitespace-nowrap">{p.receipt ? `kuitansi ${p.receipt}` : `tagihan ${p.bill}`}</span>}
  </>
);

export async function PaidEarlierList({ visit }: { visit: string }) {
  const rows = await read(visit);
  if (rows.length === 0) return null;
  return (
    <FormSection title="Sudah dibayar di kunjungan sebelumnya" description="Jangan ditagih lagi." stacked>
      <ul aria-label="Tindakan yang sudah dibayar di kunjungan sebelumnya" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {rows.map((p) => (
          <li key={p.plan_item_id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0">
            <span className="grid min-w-0 [overflow-wrap:anywhere]">
              <span className="text-sm font-medium">{p.name}</span>
              {known(p) && <span className="text-sm text-muted-foreground">Dibayar <Proof p={p} /></span>}
            </span>
            <StatusBadge tone="success">Sudah dibayar</StatusBadge>
          </li>
        ))}
      </ul>
    </FormSection>
  );
}

export async function PaidEarlierNote({ visit, item }: { visit: string; item: string }) {
  const p = (await read(visit)).find((x) => x.plan_item_id === item);
  return p ? <p className="m-0 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">Sudah dibayar di kunjungan sebelumnya{known(p) && <>: <Proof p={p} /></>}.</p> : null;
}
