// One formula (GF-10): a draft is changed and released here by the pharmacist; a released one is read, made from, replaced or withdrawn.
import { FlaskConical, PencilLine } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DetailPage, PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { StatusBadge } from "../../../../../../components/ui/status-badge";
import { FORM_LABEL, STORE_LABEL } from "../../../../apotek/labels";
import { link, muted, NotOkState } from "../../../frame";
import { qty, when } from "../../../labels";
import { loadFormula } from "../../data";
import { FormulaForm, ReleaseForm, WithdrawSheet } from "../../forms";
import { keeps, STATE } from "../../labels";

export const metadata: Metadata = { title: "Formula Racikan" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params, sp = await searchParams, d = await loadFormula(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Formula Racikan" page="/stok/racik" />;
  const { p: { formula: f, versions, on }, options } = d.data, unit = f.item.unit, maker = d.role === "pharmacist", released = versions.find((v) => v.state === "released"), draft = versions.find((v) => v.state === "draft");
  const back = { label: "Racik Persediaan", href: "/stok/racik" }, title = f.item.name, version = `Versi ${f.version}`;
  if (maker && options && f.state === "draft") {
    return (
      <>
        <PageTitle title={title} back={back} status={{ tone: STATE.draft.tone, label: STATE.draft.label }} subtitle={`${version}. Ditulis ${f.created_by ?? "apoteker"}, ${when(f.created_at)}`} actionSlot={<WithdrawSheet ctx={d.ctx} formula={f.id} draft />} />
        {sp.ok === "draf" && <p role="status" className="m-0 text-sm font-medium text-success">Draf disimpan. Periksa isinya, lalu rilis.</p>}
        <section aria-label="Rilis" className="min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-[16px] @t4/page:p-[24px]"><ReleaseForm ctx={d.ctx} formula={f.id} replaces={released?.version ?? null} /></section>
        <FormulaForm key={f.id} ctx={d.ctx} options={options} start={f} id={f.id} back="/stok/racik" />
      </>
    );
  }
  return (
    <DetailPage as="section" title={title} subtitle={version} back={back} status={{ tone: STATE[f.state].tone, label: STATE[f.state].label }}
      primaryAction={maker && on && f.state === "released" ? { label: "Buat Racikan", href: `/stok/racik/formula/${f.id}/buat`, icon: <FlaskConical aria-hidden="true" /> } : undefined}
      secondary={maker && f.state === "released" ? [draft ? { label: "Buka Draf", href: `/stok/racik/formula/${draft.id}`, icon: <PencilLine aria-hidden="true" /> } : { label: "Tulis Versi Baru", href: `/stok/racik/formula/baru?dari=${f.id}`, icon: <PencilLine aria-hidden="true" /> }] : undefined}
      facts={[["Jumlah jadi", qty(Number(f.yield), unit)], ["Bentuk sediaan", FORM_LABEL[f.form] ?? f.form], ["Batas pakai", keeps(f.use_by_days)], ["Simpan", STORE_LABEL[f.storage]],
        ["Dirilis", f.released_at ? `${when(f.released_at)}${f.released_by ? `, ${f.released_by}` : ""}` : "Belum dirilis"], ...(f.use_by_reason ? [["Alasan batas pakai", f.use_by_reason] as [string, string]] : []), ...(f.end_reason ? [["Alasan ditarik", f.end_reason] as [string, string]] : [])]}
      sections={[
        { id: "bahan", label: "Bahan", content: <ul className="m-0 grid min-w-0 max-w-[35em] list-none gap-1 p-0 text-sm">{f.ingredients.map((i, n) => <li key={n} className="flex min-w-0 flex-wrap justify-between gap-x-4 [overflow-wrap:anywhere]"><span>{i.name}</span><span className="tabular font-medium">{qty(Number(i.quantity), i.unit)}</span></li>)}</ul> },
        { id: "langkah", label: "Langkah pembuatan", content: <p className="m-0 max-w-[75ch] whitespace-pre-line text-sm [overflow-wrap:anywhere]">{f.steps}</p> },
        { id: "versi", label: "Versi", side: true, content: (
          <ul className="m-0 grid min-w-0 list-none gap-2 p-0 text-sm">{versions.map((v) => (
            <li key={v.id} className="flex min-w-0 flex-wrap items-center gap-2">{v.id === f.id ? <span className="font-medium">{`Versi ${v.version}`}</span> : <Link href={`/stok/racik/formula/${v.id}`} className={link}>{`Versi ${v.version}`}</Link>}<StatusBadge tone={STATE[v.state].tone}>{STATE[v.state].label}</StatusBadge></li>
          ))}</ul>) },
        ...(maker && f.state === "released" ? [{ id: "tarik", label: "Tidak dipakai lagi", side: true, content: <div className="grid min-w-0 gap-3"><p className={muted}>Untuk mengganti isinya, tulis versi baru. Tarik formula bila racikan ini tidak dibuat lagi.</p><WithdrawSheet ctx={d.ctx} formula={f.id} draft={false} /></div> }] : []),
      ]} />
  );
}
export default function FormulaPage(props: Props) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={5} record />}><Body {...props} /></Suspense></main>;
}
