// Tulis Formula (GF-10): a first formula, or the next version of a released one (?dari=<formula>). Pharmacist only.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../../components/ui/states";
import { NotOkState } from "../../../frame";
import { loadFormula, loadNew } from "../../data";
import { FormulaForm } from "../../forms";

const TITLE = "Tulis Formula";
export const metadata: Metadata = { title: TITLE };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ searchParams }: Props) {
  const sp = await searchParams, d = await loadNew();
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/stok/racik" roles={["pharmacist"]} />;
  const from = typeof sp.dari === "string" ? await loadFormula(sp.dari) : null, start = from?.kind === "ok" ? from.data.p.formula : null;
  const draft = start && d.data.results.find((r) => r.stock_item_id === start.item.stock_item_id)?.draft;
  if (draft) redirect(`/stok/racik/formula/${draft}`);
  return (
    <>
      <PageTitle title={start ? `Versi baru ${start.item.name}` : TITLE} back={{ label: "Racik Persediaan", href: "/stok/racik" }} subtitle="Bahan untuk satu kali pembuatan, langkahnya, dan berapa lama tahan." />
      {d.data.results.length === 0 ? <BlockedState reason="Belum ada barang bergolongan Racikan" unblock="Tambah barangnya di Master Item, lalu pilih golongan Racikan di Golongan Produk" />
        : <FormulaForm ctx={d.ctx} options={d.data} start={start} item={typeof sp.barang === "string" ? sp.barang : undefined} id={null} back={start ? `/stok/racik/formula/${start.id}` : "/stok/racik"} />}
    </>
  );
}
export default function TulisFormulaPage(props: Props) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={5} />}><Body {...props} /></Suspense></main>;
}
