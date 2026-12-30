// Pengembalian Bahan (PR-17, UX-10; PLAN rank 25): the leftover room materials waiting for the pharmacist, oldest first. The pharmacist only
// decides: back to stock or discarded. What was opened, damaged, is a part of a vial or is held cannot go back to stock, and the row says why.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle, RowList } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { activeZone } from "../../active-zone";
import { NoBranch } from "../../ruang/no-branch";
import { amount, BLOCK_LABEL, CONDITION_LABEL, day, when } from "../../ruang/sisa/labels";
import { emptyShelf } from "../empty";
import { loadReturns } from "./data";
import { DecideForm, DecideNotice, DecideProvider } from "./forms";

export const metadata: Metadata = { title: "Pengembalian Bahan" };
const TITLE = "Pengembalian Bahan";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

async function Body() {
  const d = await loadReturns();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "pengembalian bahan", page: "/apotek/pengembalian", role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title={TITLE} />;
  const tz = await activeZone();
  const { returns, depots } = d.list;
  return (
    <DecideProvider>
      <ListPage as="section" title={TITLE} noun="pengembalian" subtitle="Sisa bahan dari ruang tindakan: terima ke stok, atau buang." toolbar={<DecideNotice />}
        state={returns.length === 0 ? emptyShelf("Tidak ada bahan yang menunggu. Sisa bahan dari ruang tindakan muncul di sini.") : { kind: "rows" }}>
        <RowList label={TITLE}>
          {returns.map((r) => {
            const label = r.lines.map((l) => `${l.name} · ${amount(l.quantity, l.unit)}`).join(", ");
            const named = r.lines.map((l) => `${l.name} · ${amount(l.quantity, l.unit)} batch ${l.batch_no}`).join(", "); // two batches of one material are two rows
            return (
              <li key={r.id} className="@container min-w-0">
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-center gap-x-8 gap-y-3 px-[16px] py-4 @min-[52em]:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]">
                  <div className="grid min-w-0 gap-1 @min-[80em]:grid-cols-2 @min-[80em]:items-center @min-[80em]:gap-x-8">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h2 className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{label}</h2>
                      <StatusBadge tone={r.condition === "unopened" ? "neutral" : "warning"}>{CONDITION_LABEL[r.condition]}</StatusBadge>
                    </div>
                    <p className="m-0 text-sm [overflow-wrap:anywhere]">{r.lines.map((l) => `${r.lines.length > 1 ? `${l.name}: ` : ""}Batch ${l.batch_no}, kedaluwarsa ${day(l.expiry)}`).join("; ")}</p>
                    <p className={muted}>{[`Dari ${r.room}`, r.proposed_by ? `dicatat ${r.proposed_by}` : null, when(r.proposed_at, tz)].filter(Boolean).join(" · ")}</p>
                    {r.blocked && <p className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{BLOCK_LABEL[r.blocked]}</p>}
                  </div>
                  <DecideForm ctx={d.ctx} id={r.id} label={named} depots={r.blocked ? [] : depots} cold={d.cold.has(r.id)} />
                </div>
              </li>
            );
          })}
        </RowList>
      </ListPage>
    </DecideProvider>
  );
}

export default function PengembalianPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}><Body /></Suspense>
    </main>
  );
}
