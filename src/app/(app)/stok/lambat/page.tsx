// Lambat & Hampir Kedaluwarsa (GF-8): the batches that stand still or will be left over on their last day, the rupiah tied up in them, and one decision for each.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { DataTable, UntilTier } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { slowActions, slowGoods, type SlowRow, tiedUp } from "../../../../modules/inventory/slow";
import { rp } from "../../keuangan/biaya/labels";
import { branchPage } from "../akan-habis/data";
import { branchQ, muted, NotOkState, Section, wideRole } from "../frame";
import { date, nearTone, qty } from "../labels";
import { DecideSheet } from "./forms";
import { ACTION, VIEWS } from "./labels";

const TITLE = "Lambat & Hampir Kedaluwarsa";
export const metadata: Metadata = { title: TITLE };
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams, one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const x = await branchPage(one("cabang"), slowGoods);
  if (x.kind !== "ok") return <NotOkState d={x} title={TITLE} page="/stok/lambat" />;
  const { rows, may_decide, today } = x.data, wide = wideRole(x.role), q = branchQ(x.role, x.branch.id), money = x.role !== "pharmacist";
  const view = VIEWS.find((v) => v.key === one("lihat")) ?? VIEWS[0], open = rows.filter((r) => !r.decision), shown = open.filter(view.has), decided = rows.filter((r) => r.decision);
  const href = (key: string) => { const u = new URLSearchParams({ ...(wide ? { cabang: x.branch.id } : {}), ...(key === VIEWS[0].key ? {} : { lihat: key }) }).toString(); return `/stok/lambat${u ? `?${u}` : ""}`; };
  const button = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");
  const next = (r: SlowRow) => {
    const at = `batch=${r.batch_id}${wide ? `&cabang=${x.branch.id}` : ""}`;
    if (r.decision?.action === "send" && ["pharmacist", "purchasing"].includes(x.role)) return <Link className={button} href={`/pembelian/transfer/baru?${at}`}>Kirim Transfer</Link>;
    if (r.decision?.action === "return" && ["pharmacist", "purchasing"].includes(x.role)) return <Link className={button} href={`/pembelian/retur/baru?${at}`}>Catat Retur</Link>;
    return null;
  };
  const usage = (r: SlowRow) => (r.idle >= 30 ? `Diam ${r.idle} hari` : r.weekly === null ? "Belum terpakai" : `${qty(Math.round(r.weekly * 10) / 10, r.unit)} per minggu`);
  const goods = { id: "barang", label: "Barang", cell: (r: SlowRow) => <ItemCell name={r.name} href={`/stok/item/${r.item_id}${q}`} code={[`Batch ${r.batch_no}`, r.supplier].filter(Boolean).join(", ")} /> };
  const value = money ? [{ id: "nilai", label: "Nilai", numeric: true, at: "t3" as const, total: rp(tiedUp(shown)), off: (r: SlowRow) => r.value === null, cell: (r: SlowRow) => (r.value === null ? "Belum ada harga" : rp(r.value)) }] : [];
  return (
    <ListPage as="section" title={TITLE} subtitle="Barang yang diam di rak atau tidak akan habis sebelum kedaluwarsa. Putuskan sekarang, selagi masih laku."
      branch={wide && <BranchSelect ctx={{ b: "" }} branches={x.branches} active={x.branch.id} path="/stok/lambat" />}
      filters={rows.length > 0 ? VIEWS.map((v) => ({ label: v.label, href: href(v.key), active: v === view, count: open.filter(v.has).length })) : undefined}
      state={rows.length === 0 ? { kind: "empty", message: "Semua barang di cabang ini bergerak dan habis sebelum kedaluwarsa." } : { kind: "rows" }}>
      <Section id="daftar" title="Daftar batch" description={money && shown.length > 0 ? `${rp(tiedUp(shown))} tertahan di ${shown.length} batch.` : undefined}>
        {shown.length === 0 ? <p className={muted}>Tidak ada batch di sini yang belum diputuskan.</p> : (
          <DataTable caption={view.label} from="40em" rows={shown} rowKey={(r) => r.batch_id} columns={[
            goods,
            { id: "sisa", label: "Sisa stok", numeric: true, cell: (r) => <><span className="whitespace-nowrap">{qty(r.quantity, r.unit)}</span><UntilTier at="t4">{usage(r)}</UntilTier>{money && r.value !== null && <UntilTier at="t3">{rp(r.value)}</UntilTier>}</> },
            { id: "diam", label: "Pemakaian", numeric: true, at: "t4", cell: usage },
            { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (r) => <span className="grid min-w-0 justify-items-start gap-0.5">{date(r.expiry)}{r.left_over > 0 && <StatusBadge tone={r.weekly === null && r.days_left > 90 ? "warning" : nearTone(r.days_left)}>{`Sisa ${qty(Math.ceil(r.left_over), r.unit)} tidak terpakai`}</StatusBadge>}</span> },
            ...value,
            ...(may_decide ? [{ id: "aksi", label: "Aksi", numeric: true, cell: (r: SlowRow) => <DecideSheet key={r.batch_id} ctx={x.ctx} batch={r.batch_id} title={`${r.name}, batch ${r.batch_no}`} actions={slowActions(r)} tomorrow={plus(today, 1)} month={plus(today, 30)} /> }] : []),
          ]} />
        )}
        {!may_decide && shown.length > 0 && <p className={muted}>Apoteker, Pembelian, atau Manajer yang memutuskan.</p>}
      </Section>
      {decided.length > 0 && (
        <Section id="diputuskan" title={`Sudah diputuskan (${decided.length})`} description="Muncul lagi di daftar pada tanggalnya, bila barangnya masih ada.">
          <DataTable caption="Batch yang sudah diputuskan" rows={decided} rowKey={(r) => r.batch_id} columns={[
            goods,
            { id: "sisa", label: "Sisa stok", numeric: true, cell: (r) => qty(r.quantity, r.unit) },
            { id: "putusan", label: "Keputusan", cell: (r) => <span className="grid min-w-0 gap-0.5"><span className="font-medium">{ACTION[r.decision!.action].label}</span><span className={muted}>{[r.decision!.by, r.decision!.note].filter(Boolean).join(". ")}</span></span> },
            { id: "sampai", label: "Lihat lagi", cell: (r) => date(r.decision!.until) },
            { id: "lanjut", label: "Lanjutkan", numeric: true, off: (r) => next(r) === null, cell: (r) => next(r) ?? "Tidak ada" },
          ]} />
        </Section>
      )}
    </ListPage>
  );
}

export default function LambatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense></main>;
}
