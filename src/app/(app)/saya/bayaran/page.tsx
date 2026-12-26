// Bayaran Saya (PF-2, PR-23, 0500): the paid sheets of the signed-in person, newest first, each with its slip. Nobody sees somebody else's pay here.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { WorkRow } from "../../../../components/templates/rows";
import { ListPage, RowList } from "../../../../components/templates/templates";
import { withTenantContext } from "../../../../db/rls/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { myPay } from "../../../../modules/pay/pay";
import { day, rp } from "../../komisi/labels";
import { monthName } from "../../staf/bayaran/labels";

export const metadata: Metadata = { title: "Bayaran Saya" };
const HEAD = { title: "Bayaran Saya", subtitle: "Uang duduk, bonus, potongan, dan komisi Anda yang sudah dibayar." };

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return <ListPage {...HEAD} as="section" state={{ kind: "permission", object: "bayaran", page: "/saya/bayaran" }} />;
  const rows = await withTenantContext(await appPool(), rc.active.context, (db) => myPay(db));
  return (
    <ListPage {...HEAD} as="section" noun="slip" state={rows.length > 0 ? { kind: "rows" } : { kind: "empty", message: "Belum ada bayaran yang dicatat untuk Anda. Slip muncul setelah Keuangan menandainya dibayar." }}>
      <RowList label="Slip bayaran">
        {rows.map((r) => (
          <WorkRow key={r.sheet_id} name={monthName(r.period)} href={`/saya/bayaran/${r.sheet_id}`} next={<span className="font-semibold tabular-nums">{rp(r.total)}</span>}
            detail={[`Dibayar ${day(r.paid_on)}`, r.seat !== 0 && `uang duduk ${rp(r.seat)}`, r.other !== 0 && `bonus dan potongan ${rp(r.other)}`, r.commission !== 0 && `komisi ${rp(r.commission)}${r.apart ? ", dibayar terpisah" : ""}`].filter(Boolean).join(" · ")} />
        ))}
      </RowList>
    </ListPage>
  );
}

export default function BayaranSayaPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage {...HEAD} as="section" state={{ kind: "loading" }} />}><Body /></Suspense>
    </main>
  );
}
