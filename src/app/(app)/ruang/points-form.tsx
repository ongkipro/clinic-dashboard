"use client";
// Catat Titik yang Dikerjakan: the list starts from the plan (or the version saved last); who gave the care changes a dose, adds or drops a point and
// confirms it once. No dose is ever suggested: a new point has an empty dose. The buttons and the position fields are the way without a pointer.
import { useId, useState } from "react";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type Point, pointTotals } from "../../../modules/treatment/point-sums";
import { PaperSheet } from "../pelimpahan/forms";
import { NoAuthenticator, TotpField } from "../pemeriksaan/forms";
import { doseOf, formatDose, MAP_LABEL, UNIT_LABEL } from "../pemeriksaan/labels";
import { Dot, DRAWING, Outline, totalText } from "../pemeriksaan/point-map";
import { pointsAction } from "./points-actions";

type Products = { id: string; name: string }[];
type Row = { id: number; template: string; x: number; y: number; label: string; item: string; dose: string; unit: string };
type P = { products: Products; first: Point[] };
export function PointsForm({ ctx, execution, name, may, factor, seen, planned, ...p }: P & {
  ctx: RenderedContext; execution: string; name: string; may: "write" | "correct"; factor: boolean; seen: number; planned: boolean;
}) {
  const id = useId();
  const correct = may === "correct";
  if (correct && !factor) return <NoAuthenticator />;
  const label = correct ? "Koreksi Titik" : seen ? "Ubah Titik yang Dikerjakan" : "Catat Titik yang Dikerjakan";
  return (
    <PaperSheet ctx={ctx} action={pointsAction} label={label} name={`${label} ${name}`} save={correct ? "Tanda Tangani Koreksi" : "Simpan Titik"}
      note={correct ? "Koreksi disimpan sebagai versi baru dan ditandatangani. Versi lama tetap tersimpan." : planned ? "Daftar ini diisi dari rencana dokter. Ubah menjadi yang benar-benar dikerjakan." : "Tulis titik dan dosis yang benar-benar dikerjakan."}
      hidden={{ execution, seen: String(seen), ...(correct ? { sign: "on" } : {}) }}>
      {(typed) => (
        <>
          <Editor {...p} />
          {correct && <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder="Contoh: Dosis dahi kiri salah tulis" className={FIELD_INPUT} />}</Field>}
          <label className="flex min-h-[var(--target-clinical)] min-w-0 cursor-pointer items-center gap-3 text-sm">
            <input type="checkbox" name="confirm" required className="size-5 shrink-0 accent-primary" />
            <span className="min-w-0">Titik dan dosis ini sesuai dengan yang dikerjakan</span>
          </label>
          {correct && <TotpField id={id} hint="6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir." />}
        </>
      )}
    </PaperSheet>
  );
}

function Editor({ products, first }: P) {
  const id = useId();
  const [rows, setRows] = useState<Row[]>(() => first.map((p, i) => ({ id: i, template: p.template, x: p.x, y: p.y, label: p.label, item: p.item_id ?? "", dose: formatDose(p.dose_micro), unit: p.dose_unit })));
  const [next, setNext] = useState(first.length);
  const [template, setTemplate] = useState(first[0]?.template ?? "face_front");
  const [picked, setPicked] = useState<number | null>(null);
  const set = (row: number, change: Partial<Row>) => setRows((all) => all.map((r) => (r.id === row ? { ...r, ...change } : r)));
  // The product and unit follow the point before it; the dose never does.
  const add = (x: number, y: number) => {
    const last = rows.at(-1);
    setRows([...rows, { id: next, template, x, y, label: "", item: last?.item ?? (products.length === 1 ? products[0].id : ""), dose: "", unit: last?.unit ?? "unit" }]);
    setPicked(next);
    setNext(next + 1);
  };
  const tap = (e: React.MouseEvent<SVGSVGElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const at = (v: number) => Math.min(1000, Math.max(0, Math.round(v * 1000)));
    add(at((e.clientX - b.left) / b.width), at((e.clientY - b.top) / b.height));
  };
  const sums = pointTotals(rows.flatMap((r) => {
    const dose = doseOf(r.dose);
    return dose === null ? [] : [{ template: r.template, x: r.x, y: r.y, label: r.label, dose_micro: dose, dose_unit: r.unit, ...(r.item ? { item_id: r.item, name: products.find((p) => p.id === r.item)?.name } : {}) }];
  }));
  return (
    <div className="@container grid min-w-0 gap-3">
      <input type="hidden" name="points" value={JSON.stringify(rows.map((r) => ({ ...r, id: undefined })))} />
      <div className="grid min-w-0 items-start gap-4 @min-[40rem]:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-2">
          <FormSegmented value={template} onValueChange={setTemplate} aria-label="Gambar" className="grid grid-cols-2" options={Object.entries(MAP_LABEL).map(([value, label]) => ({ value, label }))} />
          <svg viewBox="0 0 1000 1000" role="img" aria-label={`${MAP_LABEL[template]}: ${rows.filter((r) => r.template === template).length} titik`} onClick={tap} className={`${DRAWING} max-w-64 cursor-crosshair`}>
            <Outline template={template} />
            {rows.map((r, i) => r.template === template && <Dot key={r.id} x={r.x} y={r.y} n={i + 1} picked={r.id === picked} />)}
          </svg>
          <p className="m-0 text-xs text-muted-foreground">{`Ketuk gambar untuk menambah titik.${products.length ? "" : " Nama produk bisa dipilih setelah bahannya diminta untuk tindakan ini."}`}</p>
          <Button type="button" variant="outline" onClick={() => add(500, 500)}>Tambah Titik</Button>
        </div>
        {rows.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum ada titik.</p> : (
          <ol aria-label="Titik yang dikerjakan" className="m-0 grid min-w-0 list-none gap-3 p-0">
            {rows.map((r, i) => {
              const f = (k: string) => `${id}-${r.id}-${k}`;
              return (
                <li key={r.id} onFocus={() => { setPicked(r.id); setTemplate(r.template); }} className={`grid min-w-0 gap-2 rounded-lg border p-3 ${r.id === picked ? "border-primary" : "border-border"}`}>
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{`Titik ${i + 1}`} <span className="font-normal text-muted-foreground">{MAP_LABEL[r.template]}</span></span>
                    <Button type="button" variant="ghost" aria-label={`Hapus titik ${i + 1}`} onClick={() => setRows(rows.filter((x) => x.id !== r.id))}>Hapus</Button>
                  </div>
                  <div className="grid min-w-0 grid-cols-2 items-start gap-2 @min-[56rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6rem_6rem]">
                    <div className="grid min-w-0 content-start gap-1 max-[420px]:col-span-2"><label htmlFor={f("k")} className={FIELD_LABEL}>Keterangan</label>
                      <input id={f("k")} required maxLength={120} value={r.label} onChange={(e) => set(r.id, { label: e.target.value })} placeholder="Contoh: Dahi kiri" className={FIELD_INPUT} /></div>
                    {products.length > 0 && <div className="grid min-w-0 content-start gap-1 max-[420px]:col-span-2"><label htmlFor={f("p")} className={FIELD_LABEL}>Produk</label>
                      <FormSelect id={f("p")} value={r.item} onValueChange={(item) => set(r.id, { item })}>
                        <option value="">Tanpa nama produk</option>
                        {products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </FormSelect></div>}
                    <div className="grid min-w-0 content-start gap-1"><label htmlFor={f("d")} className={FIELD_LABEL}>Dosis</label>
                      <FormInput id={f("d")} lock="none" inputMode="decimal" required value={r.dose} onChange={(e) => set(r.id, { dose: e.target.value })} /></div>
                    <div className="grid min-w-0 content-start gap-1"><label htmlFor={f("u")} className={FIELD_LABEL}>Satuan</label>
                      <FormSelect id={f("u")} value={r.unit} onValueChange={(unit) => set(r.id, { unit })}>
                        {Object.entries(UNIT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </FormSelect></div>
                  </div>
                  <Disclosure summary="Posisi di gambar">
                    <div className="grid min-w-0 grid-cols-2 gap-2 pt-1">
                      {(["x", "y"] as const).map((k) => (
                        <div key={k} className="grid min-w-0 content-start gap-1"><label htmlFor={f(k)} className={FIELD_LABEL}>{k === "x" ? "Dari kiri (0 sampai 1000)" : "Dari atas (0 sampai 1000)"}</label>
                          <FormInput id={f(k)} lock="digits" maxLength={4} value={r[k]} onChange={(e) => set(r.id, { [k]: Math.min(1000, Number(e.target.value) || 0) })} /></div>
                      ))}
                    </div>
                  </Disclosure>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {sums.length > 0 && <ul aria-label="Jumlah" aria-live="polite" className="m-0 grid min-w-0 list-none gap-0.5 p-0 text-sm font-medium [overflow-wrap:anywhere]">{sums.map((t) => <li key={`${t.item_id}:${t.unit}`}>{totalText(t)}</li>)}</ul>}
    </div>
  );
}
