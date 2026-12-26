"use client";
// The labels for the pots of one making (GF-10), on the same label paper as the etiket. No patient here: at the hand-over the etiket of the prescription comes on top.
import { useState } from "react";
import { Printer } from "lucide-react";
import { cn } from "cn";
import { FormColumns, FormFoot, FormGuide, FormRow, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { FormInput } from "../../../../components/ui/form-input";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import "../../apotek/label.css";
import { saveLabelSize, useLabelSize } from "../../apotek/label-stickers";
import { LABEL_SIZES, type LabelSize } from "../../apotek/label-text";

export type PotLabel = { clinic: string; branch: string; item: string; batch: string; made: string; until: string; store: string };
const MOST = 200;
export function PotLabels({ label: x, count }: { label: PotLabel; /** what is left, as a first guess */ count: number }) {
  const size = useLabelSize(), { w, h, pad, name } = LABEL_SIZES[size];
  const [typed, setTyped] = useState(String(Math.min(MOST, Math.max(1, count))));
  const n = /^\d{1,3}$/.test(typed) ? Math.min(MOST, Number(typed)) : 0;
  const zoom = h === null ? 1 : 1.6;
  const sticker = (i: number) => (
    <div key={i} data-part="etiket-frame" className={cn(i === 0 ? "overflow-hidden rounded-[4px] border border-border shadow-sm" : "hidden print:block")} style={i === 0 ? { width: `${w * zoom}mm`, height: h === null ? undefined : `${h * zoom}mm` } : undefined}>
      <article data-part="sticker" style={{ width: `${w}mm`, minHeight: h === null ? undefined : `${h - 0.25}mm`, padding: `${pad}mm`, transform: i === 0 && zoom !== 1 ? `scale(${zoom})` : undefined }}>
        <p data-line="clinic">{`${x.clinic}, ${x.branch}`}</p><p data-line="name">{x.item}</p><p data-line="line">{`Batch ${x.batch}`}</p><p data-line="line">{`Dibuat ${x.made}`}</p><p data-line="box">{`Pakai sebelum ${x.until}`}</p><p data-line="line">{x.store}</p>
      </article>
    </div>
  );
  return (
    <FormColumns side={<FormGuide title="Di jendela cetak" items={[`Pilih printer etiket dan kertas ${h === null ? "gulungan 76 mm" : name}.`, "Margin: Tidak ada. Skala: 100%.", "Matikan Header dan footer.", "Saat diserahkan ke pasien, etiket resepnya tetap ditempel."]} />}>
      <FormSection title="Label wadah" description="Satu label untuk satu wadah.">
        <FormRow label="Jumlah label" htmlFor="jumlah-label" help={`Paling banyak ${MOST}.`}><FormInput id="jumlah-label" lock="none" className="max-w-32" inputMode="numeric" maxLength={3} value={typed} onChange={(e) => setTyped(e.target.value)} /></FormRow>
        <FormRow label="Ukuran kertas"><FormSegmented aria-label="Ukuran kertas" value={size} onValueChange={(v) => saveLabelSize(v as LabelSize)} options={Object.entries(LABEL_SIZES).map(([value, l]) => ({ value, label: l.name }))} /></FormRow>
        <FormRow label="Hasil cetak">
          <style>{`@media print { @page { size: ${w}mm ${h ?? 60}mm; margin: 0; } }`}</style>
          <section aria-label="Label cetak" data-print="etiket" data-etiket={size} className="flex min-w-0 flex-wrap items-start gap-4">{Array.from({ length: Math.max(1, n) }, (_, i) => sticker(i))}</section>
        </FormRow>
      </FormSection>
      <FormFoot><Button type="button" disabled={n === 0} onClick={() => window.print()}><Printer aria-hidden="true" /> {n > 1 ? `Cetak ${n} Label` : "Cetak Label"}</Button></FormFoot>
    </FormColumns>
  );
}
