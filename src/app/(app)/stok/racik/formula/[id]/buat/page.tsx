// Buat Racikan for stock (GF-10): first the amount, then what each ingredient takes and where it lies, then the record. Pharmacist only.
import type { Metadata } from "next";
import { Suspense } from "react";
import { DataTable } from "../../../../../../../components/templates/data-table";
import { FormColumns, FormGuide } from "../../../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../../../components/templates/templates";
import { Button } from "../../../../../../../components/ui/button";
import { Field } from "../../../../../../../components/ui/field";
import { FormInput } from "../../../../../../../components/ui/form-input";
import { BlockedState, LoadingList } from "../../../../../../../components/ui/states";
import { StatusBadge } from "../../../../../../../components/ui/status-badge";
import { formatQtyId, qtyField } from "../../../../../../../modules/import/sheet";
import { enoughIn, overWeek } from "../../../../../../../modules/inventory/making";
import { muted, NotOkState, Section } from "../../../../frame";
import { date, qty } from "../../../../labels";
import { loadFormula, loadPlan } from "../../../data";
import { MakeForm } from "../../../forms";

const TITLE = "Buat Racikan";
export const metadata: Metadata = { title: TITLE };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ params, searchParams }: Props) {
  const { id } = await params, sp = await searchParams, raw = typeof sp.jumlah === "string" ? sp.jumlah : "", typed = qtyField(raw), good = /^\d{1,7}(\.\d{1,4})?$/.test(typed) && Number(typed) > 0;
  const f = await loadFormula(id);
  if (f.kind !== "ok") return <NotOkState d={f} title={TITLE} page="/stok/racik" roles={["pharmacist"]} />;
  const quantity = good ? typed : String(Number(f.data.p.formula.yield)), d = await loadPlan(id, quantity);
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/stok/racik" roles={["pharmacist"]} />;
  const { on, formula, depots, need } = d.data, unit = formula.item.unit, back = `/stok/racik/formula/${id}`, ready = depots.filter(enoughIn), n = Number(quantity);
  const extras = formula.ingredients.filter((i) => !i.item_id);
  const warn = overWeek(need, n) ? `Bersama stok yang ada menjadi ${qty(Number(need.stock) + n, unit)}, lebih dari pemakaian seminggu (${qty(Math.round(Number(need.weekly) * 10) / 10, unit)}).` : null;
  return (
    <>
      <PageTitle title={TITLE} back={{ label: "Formula Racikan", href: back }} subtitle={`${formula.item.name}, versi ${formula.version}. Stok sekarang ${qty(Number(need.stock), unit)}. ${need.weekly === null ? "Belum ada pemakaian di cabang ini." : `Dipakai ${qty(Math.round(Number(need.weekly) * 10) / 10, unit)} per minggu.`}`} />
      {formula.state !== "released" || !on ? <BlockedState reason={on ? "Formula ini tidak dipakai lagi" : "Racik Persediaan sedang tidak aktif"} unblock={on ? "Buka versi yang dirilis di Racik Persediaan" : "Owner menyalakannya di Racik Persediaan"} /> : (
        <FormColumns side={<FormGuide title="Setelah dicatat" items={["Bahan berkurang dari depot yang dipilih, yang paling cepat kedaluwarsa lebih dulu.", "Racikan masuk ke depot yang sama.", "Cetak label wadah, lalu tempel di setiap wadah."]} />}>
          <Section id="jumlah" title="Jumlah yang dibuat" description={`Formula ini untuk ${qty(Number(formula.yield), unit)}.`}>
            <form method="get" aria-label="Hitung bahan" className="flex min-w-0 flex-wrap items-end gap-3">
              <div className="min-w-0 flex-[0_1_16rem]"><Field label={`Jumlah (${unit})`} error={raw && !good ? "Tulis angka lebih dari nol." : undefined}>{(c) => <FormInput {...c} name="jumlah" lock="none" inputMode="decimal" defaultValue={raw || formatQtyId(quantity)} />}</Field></div>
              <Button type="submit" variant="outline">Hitung Bahan</Button>
            </form>
          </Section>
          <Section id="bahan" title={`Bahan untuk ${qty(n, unit)}`}>
            <div className="grid min-w-0 gap-4">
              {depots.length === 0 && <p className={muted}>Belum ada gudang atau depot apotek yang aktif di cabang ini.</p>}
              {depots.map((x) => (
                <div key={x.id} className="grid min-w-0 gap-2">
                <h3 className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{x.name}</h3>
                <DataTable caption={`Bahan di ${x.name}`} rows={x.lines} rowKey={(l) => l.name} columns={[
                  { id: "bahan", label: "Bahan", cell: (l) => <span className="[overflow-wrap:anywhere]">{l.name}</span> },
                  { id: "perlu", label: "Perlu", numeric: true, cell: (l) => qty(Number(l.quantity), l.unit) },
                  { id: "ada", label: "Ada", numeric: true, cell: (l) => qty(Number(l.free), l.unit) },
                  { id: "tanggal", label: "Paling cepat kedaluwarsa", cell: (l) => (l.expiry ? date(l.expiry) : "Tidak ada stok") },
                  { id: "cukup", label: "Cukup", cell: (l) => (Number(l.free) >= Number(l.quantity) ? <StatusBadge tone="success">Cukup</StatusBadge> : <StatusBadge tone="danger">{`Kurang ${qty(Number(l.quantity) - Number(l.free), l.unit)}`}</StatusBadge>) },
                ]} />
                </div>
              ))}
              {extras.length > 0 && <p className={muted}>{`Tidak dari stok: ${extras.map((i) => `${i.name} · ${qty(Math.round((Number(i.quantity) * n / Number(formula.yield)) * 10_000) / 10_000, i.unit)}`).join(", ")}.`}</p>}
            </div>
          </Section>
          <Section id="langkah" title="Langkah pembuatan"><p className="m-0 max-w-[75ch] whitespace-pre-line text-sm [overflow-wrap:anywhere]">{formula.steps}</p></Section>
          {ready.length === 0 ? <BlockedState reason="Bahannya tidak cukup di satu depot" unblock="Kurangi jumlahnya, atau pindahkan bahan ke satu depot lewat Transfer" />
            : raw && !good ? null : <MakeForm key={quantity} ctx={d.ctx} formula={id} quantity={quantity} unit={unit} depots={ready.map(({ id: v, name }) => ({ id: v, name }))} warn={warn} back={back} />}
        </FormColumns>
      )}
    </>
  );
}
export default function BuatRacikanPage(props: Props) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={5} />}><Body {...props} /></Suspense></main>;
}
