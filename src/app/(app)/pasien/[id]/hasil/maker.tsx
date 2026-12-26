"use client";
// Two photos drawn as one picture with the clinic's name and the days (CF-11). It is made in this browser; the bar over the eyes is part of the picture that is kept, not
// something laid over it. Without the patient's agreement nothing is sent anywhere.
import { useEffect, useRef, useState } from "react";
import { Button } from "../../../../../components/ui/button";
import { Field } from "../../../../../components/ui/field";
import { FormDatePicker } from "../../../../../components/ui/form-date";
import { FormSelect } from "../../../../../components/ui/form-select";
import { longDay } from "../../../../../modules/clinical/plans/words";
import { type Place, PLACES } from "../../../../../modules/clinical/results/words";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { PaperSheet } from "../../../pelimpahan/forms";
import type { PaperState } from "../../../pelimpahan/run";
import { addResultAction } from "../../hasil/actions";

export type Side = { id: string; width: number; height: number; on: string };
const CELL = 760; // the width of one photo in the picture; both take the shape of the earlier one
const GAP = 12;
const FOOT = 128;
export type Bar = { top: number; thick: number };
export const barBox = (b: Bar, height: number) => ({ y: Math.round((b.top / 100) * height), h: Math.max(8, Math.round((b.thick / 100) * height)) });

function draw(c: HTMLCanvasElement, img: HTMLImageElement[], sides: Side[], clinic: string, bars: Bar[] | null) {
  const high = Math.min(1_400, Math.round((CELL * sides[0].height) / sides[0].width));
  c.width = CELL * 2 + GAP;
  c.height = high + FOOT;
  const g = c.getContext("2d");
  if (!g) return;
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, c.width, c.height);
  const font = getComputedStyle(document.body).fontFamily;
  img.forEach((im, i) => {
    const x = i * (CELL + GAP);
    // cover: the whole cell is filled, what does not fit is cut evenly
    const k = Math.max(CELL / im.naturalWidth, high / im.naturalHeight);
    const [w, h] = [CELL / k, high / k];
    g.drawImage(im, (im.naturalWidth - w) / 2, (im.naturalHeight - h) / 2, w, h, x, 0, CELL, high);
    if (bars) { const b = barBox(bars[i], high); g.fillStyle = "#111111"; g.fillRect(x, b.y, CELL, b.h); }
    g.fillStyle = "#111111";
    g.textAlign = "center";
    g.font = `600 30px ${font}`;
    g.fillText(`${i === 0 ? "Sebelum" : "Sesudah"}, ${longDay(sides[i].on)}`, x + CELL / 2, high + 48, CELL - 16);
  });
  g.font = `400 26px ${font}`;
  g.fillStyle = "#444444";
  g.fillText(clinic, c.width / 2, high + 98, c.width - 32);
}
const load = (id: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("photo")); i.src = `/pasien/foto/${id}`; });

const Range = ({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) => (
  <label className="grid min-w-0 gap-1 text-sm">{label}
    <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-[var(--target)] w-full accent-primary" />
  </label>
);
const tick = "flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-3 text-sm";

/** `save`: null when the picture may only be looked at now; `why` says it. */
export function ResultMaker({ ctx, patient, clinic, sides, save }: {
  ctx: RenderedContext; patient: string; clinic: string; sides: [Side, Side]; save: { treatments: { id: string; name: string }[]; from: string; to: string } | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement[] | "failed" | null>(null);
  const [tries, setTries] = useState(0);
  const [eyes, setEyes] = useState(false);
  const [bars, setBars] = useState<[Bar, Bar]>([{ top: 34, thick: 10 }, { top: 34, thick: 10 }]);
  const [a, b] = [sides[0].id, sides[1].id];
  useEffect(() => {
    let on = true;
    Promise.all([load(a), load(b)]).then((x) => on && setImg(x), () => on && setImg("failed"));
    return () => { on = false; };
  }, [a, b, tries]);
  useEffect(() => { if (Array.isArray(img) && canvas.current) draw(canvas.current, img, sides, clinic, eyes ? bars : null); }, [img, sides, clinic, eyes, bars]);
  const set = (i: 0 | 1, p: Partial<Bar>) => setBars((v) => (i === 0 ? [{ ...v[0], ...p }, v[1]] : [v[0], { ...v[1], ...p }]));
  const label = `Sebelum ${longDay(sides[0].on)} dan sesudah ${longDay(sides[1].on)}, ${clinic}${eyes ? ", mata ditutup" : ""}`;
  // The picture goes with the form as it stands on the screen at that moment.
  const send = async (p: PaperState, f: FormData): Promise<PaperState> => {
    const blob = await new Promise<Blob | null>((ok) => (canvas.current ? canvas.current.toBlob(ok, "image/jpeg", 0.88) : ok(null)));
    if (blob) f.set("picture", blob, "hasil.jpg");
    f.set("eyes", eyes ? "1" : "");
    return addResultAction(p, f);
  };
  return (
    <div className="grid min-w-0 gap-4">
      {img === "failed" ? (
        <div role="alert" className="grid justify-items-start gap-2 text-sm"><p className="m-0">Foto tidak dapat dimuat. Bila baru membuka banyak foto, tunggu 1 menit.</p>
          <Button type="button" variant="outline" onClick={() => { setImg(null); setTries((n) => n + 1); }}>Coba Lagi</Button></div>
      ) : (
        <div className="min-w-0 max-w-[56rem]">
          {img === null && <p role="status" className="m-0 text-sm text-muted-foreground">Menyiapkan gambar…</p>}
          <canvas ref={canvas} role="img" aria-label={label} className={`block h-auto w-full rounded-lg border border-border ${img === null ? "hidden" : ""}`} />
        </div>
      )}
      <label className={tick}><input type="checkbox" checked={eyes} onChange={(e) => setEyes(e.target.checked)} className="size-5 shrink-0 accent-primary" />Tutup mata pasien</label>
      {eyes && (
        <div role="group" aria-label="Letak penutup mata" className="grid min-w-0 max-w-[56rem] grid-cols-2 gap-4">
          {([0, 1] as const).map((i) => (
            <div key={i} className="grid min-w-0 content-start gap-2">
              <Range label={`Letak di foto ${i === 0 ? "sebelum" : "sesudah"}`} min={0} max={90} value={bars[i].top} onChange={(top) => set(i, { top })} />
              <Range label={`Tebal di foto ${i === 0 ? "sebelum" : "sesudah"}`} min={4} max={30} value={bars[i].thick} onChange={(thick) => set(i, { thick })} />
            </div>
          ))}
        </div>
      )}
      {save && Array.isArray(img) && (
        <PaperSheet ctx={ctx} action={send} label="Simpan dengan Izin Pasien" prominent save="Simpan Gambar" hidden={{ patient, before: a, after: b }}
          note={`Yang disimpan adalah gambar yang tampil di layar${eyes ? ", dengan mata tertutup" : ", mata pasien terlihat"}. Perlihatkan dulu ke pasien.`}>
          {(typed) => <SaveFields {...save} typed={typed} />}
        </PaperSheet>
      )}
    </div>
  );
}
function SaveFields({ treatments, from, to, typed }: { treatments: { id: string; name: string }[]; from: string; to: string; typed: (n: string, first?: string) => string }) {
  // React resets a form after each answer; what was ticked stays because defaultChecked follows the state
  const [places, setPlaces] = useState<Place[]>([]);
  const [agreed, setAgreed] = useState(false);
  return (
    <>
      <Field label="Tindakan">{(c) => (
        <FormSelect {...c} name="item" required defaultValue={typed("item", treatments.length === 1 ? treatments[0].id : "")}>
          <option value="" disabled>Pilih tindakan</option>
          {treatments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </FormSelect>
      )}</Field>
      <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0"><legend className="p-0 text-sm font-medium">Selain ditunjukkan di klinik, pasien mengizinkan</legend>
        {(Object.keys(PLACES) as Place[]).map((p) => (
          <label key={p} className={tick}><input type="checkbox" name="place" value={p} defaultChecked={places.includes(p)} onChange={(e) => setPlaces((v) => (e.target.checked ? [...v, p] : v.filter((x) => x !== p)))} className="size-5 shrink-0 accent-primary" />{PLACES[p]}</label>
        ))}
      </fieldset>
      <Field label="Izin berakhir" help="Setelah tanggal ini gambar tidak ditampilkan lagi.">{(c) => <FormDatePicker {...c} name="ends_on" required min={from} max={to} defaultValue={typed("ends_on")} />}</Field>
      <label className={tick}><input type="checkbox" name="agreed" value="1" defaultChecked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="size-5 shrink-0 accent-primary" />
        <span className="min-w-0">Pasien sudah melihat gambar ini dan setuju gambarnya ditunjukkan ke pasien lain di klinik dan di tempat yang dicentang.</span></label>
    </>
  );
}
