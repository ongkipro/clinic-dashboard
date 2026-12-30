"use client";
// The point editor: many points on the drawings of face, neck and body, in one form field ("points"). Used by the plan of the doctor (points-plan.tsx) and by
// Catat Titik yang Dikerjakan (ruang/points-form.tsx). The name of a point is proposed from the place tapped; a dose never is: a new point and a point from a
// pattern have an empty dose. One dose may be typed for all points selected. The buttons and the position fields are the way without a pointer.
import { useId, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { FormInput } from "../../../components/ui/form-input";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { placeName } from "../../../modules/treatment/place-name";
import { type Point, pointTotals } from "../../../modules/treatment/point-sums";
import { doseOf, formatDose, MAP_LABEL, UNIT_LABEL } from "./labels";
import { Dot, DRAWING, Outline, totalText } from "./point-map";

export type Products = { id: string; name: string }[];
export type Place = { template: string; x: number; y: number; label: string };
type Row = Place & { id: number; item: string; dose: string; unit: string };
const KEEP = "tetap"; // the product of the selected points stays as it is
const clamp = (v: number) => Math.min(1000, Math.max(0, Math.round(v)));

/** Move a point within 0..1000; if its label is still the proposed placeName of the old spot, it follows to the new spot. */
export function movedTo<T extends Place>(row: T, x: number, y: number): T {
  const nx = clamp(x);
  const ny = clamp(y);
  const label = row.label === placeName(row.template, row.x, row.y) ? placeName(row.template, nx, ny) : row.label;
  return { ...row, x: nx, y: ny, label };
}

export function PointsEditor({ products, first, patterns = [], noProducts = "" }: {
  products: Products; first: Point[]; patterns?: { id: string; name: string; points: Place[] }[]; /** said when there is no product to choose */ noProducts?: string;
}) {
  const id = useId();
  const hitPoint = useRef(false);
  const dragRef = useRef<{ id: number; pointerId: number; x: number; y: number; dx: number; dy: number; moved: boolean } | null>(null); // dx, dy: from the finger to the middle of the point
  const [rows, setRows] = useState<Row[]>(() => first.map((p, i) => ({ id: i, template: p.template, x: p.x, y: p.y, label: p.label, item: p.item_id ?? "", dose: formatDose(p.dose_micro), unit: p.dose_unit })));
  const [next, setNext] = useState(first.length);
  const [template, setTemplate] = useState(first[0]?.template ?? "face_front");
  const [picked, setPicked] = useState<number | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const [all, setAll] = useState({ item: KEEP, dose: "", unit: "unit" });
  const [pattern, setPattern] = useState("");
  const set = (row: number, change: Partial<Row>) => setRows((old) => old.map((r) => (r.id === row ? { ...r, ...change } : r)));
  // The product and unit follow the point before it; the dose never does.
  const fresh = (places: Place[]): Row[] => {
    const last = rows.at(-1);
    return places.map((p, i) => ({ ...p, id: next + i, item: last?.item ?? (products.length === 1 ? products[0].id : ""), dose: "", unit: last?.unit ?? "unit" }));
  };
  const add = (x: number, y: number) => {
    setRows([...rows, ...fresh([{ template, x, y, label: placeName(template, x, y) }])]);
    setPicked(next);
    setNext(next + 1);
  };
  const addPattern = () => {
    const points = patterns.find((p) => p.id === pattern)?.points ?? [];
    if (points.length === 0) return;
    const more = fresh(points);
    setRows([...rows, ...more]);
    setChosen(more.map((r) => r.id)); // ready for one dose
    setNext(next + more.length);
    setTemplate(points[0].template);
    setPattern("");
  };
  const coords = (svg: SVGSVGElement, e: { clientX: number; clientY: number }) => {
    const b = svg.getBoundingClientRect();
    return { x: clamp(((e.clientX - b.left) / b.width) * 1000), y: clamp(((e.clientY - b.top) / b.height) * 1000) };
  };
  const startDrag = (row: Row, e: React.PointerEvent<SVGGElement>) => {
    hitPoint.current = true;
    setPicked(row.id);
    e.stopPropagation(); // the sheet around the editor follows a finger too (vaul)
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = coords(e.currentTarget.ownerSVGElement!, e);
    dragRef.current = { id: row.id, pointerId: e.pointerId, ...p, dx: row.x - p.x, dy: row.y - p.y, moved: false };
  };
  const moveDrag = (e: React.PointerEvent<SVGGElement>) => {
    const d = dragRef.current;
    if (d?.pointerId !== e.pointerId) return;
    const p = coords(e.currentTarget.ownerSVGElement!, e);
    if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) < 12) return;
    d.moved = true;
    setRows((old) => old.map((r) => (r.id === d.id ? movedTo(r, p.x + d.dx, p.y + d.dy) : r)));
  };
  const endDrag = (e: React.PointerEvent<SVGGElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) dragRef.current = null;
  };
  const tap = (e: React.MouseEvent<SVGSVGElement>) => {
    if (hitPoint.current) return;
    const p = coords(e.currentTarget, e);
    add(p.x, p.y);
  };
  const sel = rows.filter((r) => chosen.includes(r.id));
  const fill = () => setRows((old) => old.map((r) => (chosen.includes(r.id) ? { ...r, dose: all.dose, unit: all.unit, ...(all.item === KEEP ? {} : { item: all.item }) } : r)));
  const sums = pointTotals(rows.flatMap((r) => {
    const dose = doseOf(r.dose);
    return dose === null ? [] : [{ template: r.template, x: r.x, y: r.y, label: r.label, dose_micro: dose, dose_unit: r.unit, ...(r.item ? { item_id: r.item, name: products.find((p) => p.id === r.item)?.name } : {}) }];
  }));
  const units = Object.entries(UNIT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>);
  return (
    <div className="@container grid min-w-0 gap-3">
      <input type="hidden" name="points" value={JSON.stringify(rows.map((r) => ({ ...r, id: undefined })))} />
      <div className="grid min-w-0 items-start gap-4 @min-[40rem]:grid-cols-[minmax(15rem,2fr)_minmax(0,3fr)]">
        <div className="grid min-w-0 gap-2">
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-map`} className={FIELD_LABEL}>Gambar</label>
            <FormSelect id={`${id}-map`} value={template} onValueChange={setTemplate}>{Object.entries(MAP_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</FormSelect></div>
          <svg viewBox="0 0 1000 1000" role="img" aria-label={`${MAP_LABEL[template]}: ${rows.filter((r) => r.template === template).length} titik`}
            onPointerDownCapture={() => { hitPoint.current = false; }} onClick={tap} className={`${DRAWING} max-w-[22rem] cursor-crosshair`}>
            <Outline template={template} />
            {rows.map((r, i) => r.template === template && (
              <g key={r.id} data-point={r.id} style={{ touchAction: "none" }} className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => startDrag(r, e)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
                {r.id === picked && <circle cx={r.x} cy={r.y} r="40" fill="transparent" />}
                <Dot x={r.x} y={r.y} n={i + 1} picked={r.id === picked || chosen.includes(r.id)} />
              </g>
            ))}
          </svg>
          <p className="m-0 text-xs text-muted-foreground">{`Ketuk gambar untuk menambah titik. Geser titik untuk memindahkannya.${products.length ? "" : noProducts}`}</p>
          <Button type="button" variant="outline" onClick={() => add(500, 500)}>Tambah Titik</Button>
      {patterns.length > 0 && (
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-pt`} className={FIELD_LABEL}>Pola titik</label>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="min-w-0 grow basis-[14rem]"><FormSelect id={`${id}-pt`} value={pattern} onValueChange={setPattern}>
              <option value="">Pilih pola</option>
              {patterns.map((p) => <option key={p.id} value={p.id}>{`${p.name} (${p.points.length} titik)`}</option>)}
            </FormSelect></div>
            <Button type="button" variant="outline" disabled={!pattern} onClick={addPattern}>Tambahkan Pola</Button>
          </div>
          <p className="m-0 text-xs text-muted-foreground">Pola hanya mengisi nama dan letak titik. Dosisnya selalu Anda isi sendiri.</p></div>
      )}
        </div>
        {rows.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum ada titik.</p> : (
          <div className="grid min-w-0 gap-3">
            {rows.length > 1 && (
              <div role="group" aria-label="Isi beberapa titik sekaligus" className="grid min-w-0 gap-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <span aria-live="polite" className="text-sm font-semibold">{sel.length ? `${sel.length} titik dipilih` : "Isi beberapa titik sekaligus"}</span>
                  <Button type="button" variant="ghost" onClick={() => setChosen(sel.length === rows.length ? [] : rows.map((r) => r.id))}>{sel.length === rows.length ? "Batalkan Pilihan" : "Pilih Semua"}</Button>
                </div>
                {sel.length > 0 && (
                  <div className="grid min-w-0 grid-cols-2 items-end gap-2">
                    {products.length > 0 && <div className="col-span-2 grid min-w-0 content-start gap-1"><label htmlFor={`${id}-ap`} className={FIELD_LABEL}>Produk</label>
                      <FormSelect id={`${id}-ap`} value={all.item} onValueChange={(item) => setAll({ ...all, item })}>
                        <option value={KEEP}>Tidak diubah</option>
                        {products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </FormSelect></div>}
                    <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-ad`} className={FIELD_LABEL}>Dosis per titik</label>
                      <FormInput id={`${id}-ad`} lock="none" inputMode="decimal" value={all.dose} onChange={(e) => setAll({ ...all, dose: e.target.value })} /></div>
                    <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-au`} className={FIELD_LABEL}>Satuan</label>
                      <FormSelect id={`${id}-au`} value={all.unit} onValueChange={(unit) => setAll({ ...all, unit })}>{units}</FormSelect></div>
                    <Button type="button" variant="outline" className="col-span-2 justify-self-start" disabled={doseOf(all.dose) === null} onClick={fill}>{`Isi ke ${sel.length} Titik`}</Button>
                  </div>
                )}
              </div>
            )}
            <ol aria-label="Daftar titik" className="m-0 grid min-w-0 list-none gap-3 p-0">
              {rows.map((r, i) => {
                const f = (k: string) => `${id}-${r.id}-${k}`;
                const on = chosen.includes(r.id);
                return (
                  <li key={r.id} onFocus={() => { setPicked(r.id); setTemplate(r.template); }} className={`grid min-w-0 gap-2 rounded-lg border p-3 ${r.id === picked || on ? "border-primary" : "border-border"}`}>
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{`Titik ${i + 1}`} <span className="font-normal text-muted-foreground">{MAP_LABEL[r.template]}</span></span>
                      <span className="flex min-w-0 flex-wrap gap-1">
                        {rows.length > 1 && <Button type="button" variant={on ? "outline" : "ghost"} aria-pressed={on} aria-label={`Pilih titik ${i + 1}`} onClick={() => setChosen(on ? chosen.filter((x) => x !== r.id) : [...chosen, r.id])}>{on ? "Dipilih" : "Pilih"}</Button>}
                        <Button type="button" variant="ghost" aria-label={`Hapus titik ${i + 1}`} onClick={() => { setRows(rows.filter((x) => x.id !== r.id)); setChosen(chosen.filter((x) => x !== r.id)); }}>Hapus</Button>
                      </span>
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
                        <FormSelect id={f("u")} value={r.unit} onValueChange={(unit) => set(r.id, { unit })}>{units}</FormSelect></div>
                    </div>
                    <Disclosure summary="Posisi di gambar">
                      <div className="grid min-w-0 grid-cols-2 gap-2 pt-1">
                        {(["x", "y"] as const).map((k) => (
                          <div key={k} className="grid min-w-0 content-start gap-1"><label htmlFor={f(k)} className={FIELD_LABEL}>{k === "x" ? "Dari kiri (0 sampai 1000)" : "Dari atas (0 sampai 1000)"}</label>
                            <FormInput id={f(k)} lock="digits" maxLength={4} value={r[k]} onChange={(e) => {
                              const v = Number(e.target.value) || 0;
                              setRows((old) => old.map((row) => (row.id === r.id ? movedTo(row, k === "x" ? v : row.x, k === "y" ? v : row.y) : row)));
                            }} /></div>
                        ))}
                      </div>
                    </Disclosure>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>
      {sums.length > 0 && <ul aria-label="Jumlah" aria-live="polite" className="m-0 grid min-w-0 list-none gap-0.5 p-0 text-sm font-medium [overflow-wrap:anywhere]">{sums.map((t) => <li key={`${t.item_id}:${t.unit}`}>{totalText(t)}</li>)}</ul>}
    </div>
  );
}
