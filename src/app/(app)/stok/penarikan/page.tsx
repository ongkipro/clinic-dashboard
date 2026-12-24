// Penarikan Batch (N08): the facility head answers for a recall, so the role finds a batch and sees where it went, read-only. Held batches show
// at once, any other batch by its number or item name. Tracing (?lacak=) is written to the audit log as a clinical read, so it never runs by
// itself. Holding or releasing a batch stays with the pharmacist, on the item page.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DataTable } from "../../../../components/templates/data-table";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { RECALL_MAX } from "../../../../modules/inventory/recall";
import { loadRecalls } from "../data";
import { Badged, muted, NotOkState, RecallRecipients, Section } from "../frame";
import { BATCH_STATE, date, qty } from "../labels";

const TITLE = "Penarikan Batch";
export const metadata: Metadata = { title: "Penarikan Batch — Clinic Dashboard" };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadRecalls(one(q.cari), one(q.lacak));
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/stok/penarikan" />;
  const rows = d.rows.slice(0, RECALL_MAX);
  const traced = rows.find((b) => d.recalls[b.id]);
  const trace = (id: string) => `/stok/penarikan?${new URLSearchParams({ ...(d.query && { cari: d.query }), lacak: id })}#lacak`;
  return (
    <>
      {traced && (
        <Section id="lacak" title={`Pelacakan ${traced.name}, batch ${traced.batch_no}`} description="Siapa saja yang sudah menerima batch ini.">
          <RecallRecipients trace={d.recalls[traced.id]} linkDispensing={d.role === "pharmacist"} />
        </Section>
      )}
      <ListPage as="section" title={TITLE} subtitle={`Batch yang ditarik atau ditahan di ${d.branch_name}, dan siapa yang sudah menerimanya.`}
        search={{ name: "cari", label: "Cari nomor batch atau item", value: d.query, action: "/stok/penarikan" }}
        state={rows.length > 0 ? { kind: "rows" } : d.query ? { kind: "filtered-empty", message: `Tidak ada batch yang cocok dengan "${d.query}".`, clearHref: "/stok/penarikan" }
          : { kind: "empty", message: "Tidak ada batch yang ditarik atau ditahan. Batch lain bisa dicari dengan nomornya." }}>
        <DataTable caption="Batch" rows={rows} rowKey={(b) => b.id} columns={[
          { id: "item", label: "Item", cell: (b) => <span className="font-medium">{b.name}</span> },
          { id: "batch", label: "Batch", cell: (b) => b.batch_no },
          { id: "status", label: "Status", cell: (b) => <Badged badge={<StatusBadge tone={BATCH_STATE[b.state].tone}>{BATCH_STATE[b.state].label}</StatusBadge>}>{b.hold && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{b.hold.reason}</span>}</Badged> },
          { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (b) => date(b.expiry) },
          { id: "sisa", label: "Sisa", numeric: true, cell: (b) => qty(b.quantity, b.unit) },
          { id: "lacak", label: "Penerima", cell: (b) => <Link href={trace(b.id)} prefetch={false} aria-label={`Lacak penerima ${b.name}, batch ${b.batch_no}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Lacak penerima</Link> },
        ]} />
        {d.rows.length > RECALL_MAX && <p className={muted}>{`Ditampilkan ${RECALL_MAX} batch pertama. Persempit dengan nomor batch.`}</p>}
      </ListPage>
    </>
  );
}

export default function PenarikanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
