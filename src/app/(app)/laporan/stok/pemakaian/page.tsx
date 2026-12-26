// Laporan Stok ▸ Pemakaian Bahan (GF-4): per treatment and item what the recipe says and what was used, thrown away and what it was worth. It asks about the recipe, it does not
// rank people. Treatments without a recipe stand on top, because nothing can be compared there.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { Download } from "lucide-react";
import { UntilTier, DataTable } from "../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../components/templates/person";
import { ListPage } from "../../../../../components/templates/templates";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { rupiah } from "../../../../../modules/approvals/inbox";
import { difference, recipeOff, usageReport, type UsageRow } from "../../../../../modules/inventory/usage";
import { EDITORS } from "../../../layanan/data";
import { link, Section } from "../../../stok/frame";
import { qty } from "../../../stok/labels";
import { EXPORTERS, readersOf } from "../../_components/load";
import { ReportFilter } from "../../_components/report-filter";
import { BACK } from "../../notes";
import { stockTabs } from "../tabs";
import { AskBranch } from "../../../pembelian/frame";
import { address, frame, query } from "./data";

export const metadata: Metadata = { title: "Pemakaian Bahan" };
const TITLE = "Pemakaian Bahan";
const PATH = "/laporan/stok/pemakaian";
const sign = (n: number, unit: string) => (n > 0 ? `Lebih ${qty(n, unit)}` : n < 0 ? `Kurang ${qty(-n, unit)}` : "Sama");

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const asked = query(await searchParams);
  const d = await frame(asked, (db, f) => usageReport(db, f.branch.id, f.from, f.to));
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "choose") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "rows" }}><AskBranch branches={d.branches} path={address(PATH, { periode: asked.periode, dari: asked.dari, sampai: asked.sampai })} ask="Cabang mana yang ingin dilihat?" about="Pemakaian dibaca per cabang." /></ListPage>;
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "pemakaian bahan", page: PATH, role: d.role }} />;
  const { rows, bare, money } = d.data;
  const cut = (EDITORS as readonly string[]).includes(d.role);
  const total = rows.reduce((n, r) => n + (r.value ?? 0), 0);
  const off = rows.filter(recipeOff);
  const cases = (r: UsageRow) => address(`${PATH}/rincian`, { ...d.keep, layanan: r.service_id, barang: r.item_id });
  return (
    <ListPage as="section" title={TITLE} back={BACK} subtitle="Bahan yang dipakai tindakan, dibandingkan dengan resepnya." tabsLabel="Bagian laporan" tabs={(readersOf("stok") as readonly string[]).includes(d.role) ? stockTabs("pemakaian", d.keep) : undefined}
      secondary={(EXPORTERS as readonly string[]).includes(d.role) && rows.length > 0 ? [{ label: "Unduh", href: address(`${PATH}/unduh`, d.keep), icon: <Download aria-hidden="true" />, download: true }] : []}
      toolbar={<ReportFilter path={PATH} from={d.from} to={d.to} max={new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })} branches={d.branches} branchId={d.branches ? d.branch.id : null} keep={d.keep} note={<span className="hidden print:inline">{`Periode ${d.label}`}</span>} />}
      state={rows.length === 0 && bare.length === 0 ? { kind: "empty", message: "Belum ada bahan yang dipakai tindakan pada periode ini." } : { kind: "rows" }}>
      {bare.length > 0 && (
        <Section id="tanpa-resep" title={`Tindakan tanpa resep bahan (${bare.length})`} description={`Bahannya tidak bisa dibandingkan. ${cut ? "Isi Resep BHP di Master Layanan" : "Minta Owner, Admin Pusat, atau Manajer mengisi Resep BHP"}, atau biarkan bila memang tidak memakai bahan.`}>
          <ul className="m-0 grid min-w-0 list-none gap-x-8 gap-y-2 p-0 text-sm @t3/page:grid-cols-2">
            {bare.map((b) => <li key={b.service_id} className="[overflow-wrap:anywhere]">{cut ? <Link className={link} href={`/layanan/${b.service_id}/ubah`}>{b.service}</Link> : b.service}<span className="text-muted-foreground">{` · ${qty(b.times)} kali`}</span></li>)}
          </ul>
        </Section>
      )}
      {off.length > 0 && (
        <Section id="resep-berbeda" title={`Resep yang perlu dilihat (${off.length})`} description="Pemakaian nyata berbeda sedikitnya sepersepuluh dari resep, dihitung dari nilai tengah minimal lima tindakan.">
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0 text-sm">
            {off.map((r) => (
              <li key={`${r.service_id}${r.item_id}`} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4">
                <span className="grid min-w-0 gap-0.5"><span className="font-medium [overflow-wrap:anywhere]">{`${r.service}: ${r.item}`}</span><span className="text-muted-foreground">{`Resep ${qty(r.recipe!.now, r.recipe!.unit)}, biasanya terpakai ${qty(r.recipe!.proposed, r.recipe!.unit)}`}</span></span>
                {cut && <Link className={link} href={`/layanan/${r.service_id}/ubah?bhp=${r.recipe!.row}:${r.recipe!.proposed}`}>Sesuaikan Resep BHP</Link>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {rows.length > 0 && (
        <Section id="pemakaian" title="Pemakaian per tindakan" description={`Bahan yang dikembalikan ke stok tidak dihitung.${money ? ` Nilai bahan terpakai dan terbuang ${rupiah(total)}.` : ""}`}>
          <DataTable caption="Pemakaian bahan per tindakan" rows={rows} rowKey={(r) => `${r.service_id}${r.item_id}`} columns={[
            { id: "bahan", label: "Bahan", cell: (r) => <><ItemCell name={r.item} href={cases(r)} code={r.service ?? "Tanpa tindakan"} badge={r.bulk ? <StatusBadge tone="neutral">Perkiraan</StatusBadge> : undefined} />
              <UntilTier at="t4">{[`${qty(r.times)} kali`, r.wasted > 0 && `terbuang ${qty(r.wasted, r.unit)}`].filter(Boolean).join(", ")}</UntilTier></> },
            { id: "kali", label: "Dilakukan", numeric: true, at: "t4", cell: (r) => `${qty(r.times)} kali` },
            { id: "resep", label: "Menurut resep", numeric: true, off: (r) => r.standard === null, cell: (r) => (r.standard === null ? "Tidak ada di resep" : qty(r.standard, r.unit)) },
            { id: "terpakai", label: "Terpakai", numeric: true, cell: (r) => qty(r.used + r.estimated, r.unit) },
            { id: "selisih", label: "Selisih", numeric: true, off: (r) => r.standard === null, cell: (r) => (r.standard === null ? "Tidak ada" : sign(difference(r)!, r.unit)) },
            { id: "terbuang", label: "Terbuang", numeric: true, at: "t4", cell: (r) => qty(r.wasted, r.unit) },
            ...(money ? [{ id: "nilai", label: "Nilai", numeric: true, total: rupiah(total), off: (r: UsageRow) => r.bulk || (r.uncosted && !r.value), cell: (r: UsageRow) => (r.bulk ? "Dari hitungan ruang" : r.uncosted && !r.value ? "Belum ada harga beli" : rupiah(r.value ?? 0)) }] : []),
          ]} />
        </Section>
      )}
    </ListPage>
  );
}

export default function PemakaianPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Suspense fallback={<ListPage title={TITLE} back={BACK} state={{ kind: "loading" }} />}><main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Body searchParams={searchParams} /></main></Suspense>;
}
