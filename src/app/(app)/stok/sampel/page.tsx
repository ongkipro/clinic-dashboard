// Sampel (P03, rulebook 26): the testers and sachets of one branch and one month, with the item and who used them. The pharmacist records; owner, manager and auditor
// read. Medicine is never a sample, so the form does not offer it and the database refuses it.
import type { Metadata } from "next";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { CardNote } from "../../../../components/dashboard/section-card";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import type { Tester } from "../../../../modules/inventory/samples";
import { LoadingList } from "../../../../components/ui/states";
import { muted, NotOkState, Section, wideRole } from "../frame";
import { date, qty, when } from "../labels";
import { loadSampel } from "./data";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { SampleForm, TesterActions } from "./forms";
import { monthChips, monthName } from "./model";

export const metadata: Metadata = { title: "Sampel · Stok" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  const d = await loadSampel(one("cabang"), one("bulan"));
  if (d.kind !== "ok") return <NotOkState d={d} title="Sampel" page="/stok/sampel" />;
  const { rows, options, month, today } = d.list;
  return (
    <ListPage noun="sampel" as="section" title="Sampel" subtitle="Tester dan sachet yang keluar dari stok, dan siapa yang memakainya."
      branch={<BranchSelect ctx={d.ctx} branches={d.stock.branches} active={d.branch.id} path="/stok/sampel" />}
      filters={monthChips(month, today, wideRole(d.role) ? d.branch.id : null)} state={{ kind: "rows" }}
      actionSlot={options && options.batches.length > 0 && options.staff.length > 0 ? <SampleForm ctx={d.ctx} options={options} /> : undefined}>
      {d.testers.length > 0 && (
        <Section id="tester" title={`Tester yang terbuka (${d.testers.length})`}>
          <DataTable caption="Tester yang terbuka" rows={d.testers} rowKey={(t) => t.id} columns={[
            { id: "item", label: "Produk", cell: (t) => <ItemCell name={t.item.name} code={[`Batch ${t.batch_no}`, t.note].filter(Boolean).join(", ")} /> },
            { id: "dibuka", label: "Dibuka", cell: (t) => date(t.opened_on) },
            { id: "sampai", label: "Pakai sampai", cell: (t) => <span className="flex min-w-0 flex-wrap items-center gap-2">{date(t.use_before)}{t.days_left <= 7 && <StatusBadge tone={t.days_left < 0 ? "danger" : "warning"}>{t.days_left < 0 ? "Ganti sekarang" : t.days_left === 0 ? "Hari terakhir" : `${t.days_left} hari lagi`}</StatusBadge>}</span> },
            ...(options ? [{ id: "aksi", label: "Aksi", numeric: true, cell: (t: Tester) => <TesterActions key={t.id} ctx={d.ctx} tester={t} options={options} /> }] : []),
          ]} />
        </Section>
      )}
      <Section id="daftar" title={`${monthName(month)} (${rows.length})`}>
        {options && options.batches.length === 0 && <p className={muted}>Belum ada produk layak pakai di apotek atau gudang cabang ini untuk dijadikan sampel. Obat tidak boleh menjadi sampel.</p>}
        {rows.length === 0 ? <CardNote>Tidak ada sampel yang dicatat di bulan ini.</CardNote> : (
          <DataTable caption={`Sampel ${monthName(month)}`} rows={rows} rowKey={(r) => r.id} columns={[
            { id: "item", label: "Produk", cell: (r) => <ItemCell name={r.item.name} code={`Batch ${r.batch_no}`} /> },
            { id: "jumlah", label: "Jumlah", numeric: true, cell: (r) => qty(r.quantity, r.item.unit) },
            { id: "pemakai", label: "Dipakai oleh", cell: (r) => <PersonCell name={r.used_by} detail={r.note ?? undefined} /> },
            { id: "waktu", label: "Dicatat", cell: (r) => <PersonCell name={r.recorded_by} detail={when(r.at)} /> },
          ]} />
        )}
      </Section>
    </ListPage>
  );
}

export default function SampelPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat sampel" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
