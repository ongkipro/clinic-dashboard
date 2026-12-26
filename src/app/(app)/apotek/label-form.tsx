"use client";
// Cetak Etiket for all items of one patient (GW-3): which ones, the paper of this device, how they will look, and one button that records the
// prints and opens the print window.
import { Printer } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormColumns, FormFoot, FormGuide, FormRow, FormSection } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Blocker } from "../../../modules/pharmacy/pharmacy";
import { labelAction, type PharmacyFormState } from "./actions";
import type { LabelItem } from "./data";
import { usePrintOn } from "./forms";
import { LabelStickers, saveLabelSize, useLabelSize } from "./label-stickers";
import { LABEL_SIZES, type LabelSize } from "./label-text";
import { BLOCKER_LABEL } from "./labels";

// Without these the text of the label is not final, or the item does not leave the clinic.
const NO_LABEL: ReadonlySet<Blocker> = new Set<Blocker>(["prescription_unsigned", "prescription_expired", "needs_prescription", "special_item", "not_compounded", "not_taken", "refunded"]);

export function LabelSheetForm({ ctx, items }: { ctx: RenderedContext; items: LabelItem[] }) {
  const [s, act] = useActionState<PharmacyFormState, FormData>(labelAction, {});
  const size = useLabelSize();
  const [off, setOff] = useState<readonly string[]>([]);
  const [papers, setPapers] = useState(0);
  usePrintOn(s);
  const held = (x: LabelItem) => !!x.blocker && NO_LABEL.has(x.blocker);
  const may = (x: LabelItem) => !x.asks && !held(x);
  const chosen = items.filter((x) => may(x) && !off.includes(x.text.id));
  const paper = LABEL_SIZES[size];
  return (
    <FormColumns side={<FormGuide title="Di jendela cetak" items={[
      `Pilih printer etiket dan kertas ${paper.h === null ? "gulungan 76 mm" : paper.name}.`,
      "Margin: Tidak ada. Skala: 100%.",
      "Matikan Header dan footer.",
      "Ukuran kertas diingat di perangkat ini.",
      ...(paper.h === null ? [] : ["Alamat klinik tidak dicetak di kertas 50 mm."]),
    ]} />}>
      <form action={act} key={`a${s.n ?? 0}`} aria-label="Cetak etiket" className="contents">
        <ContextFields ctx={ctx} /><Key />
        <FormSection title="Etiket Pasien Ini" description="Satu etiket untuk satu barang. Teks yang tidak muat dilanjutkan di etiket berikutnya, lengkap dengan nama pasien.">
          <FormRow label="Barang">
            <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
              {items.map((x) => (
                <li key={x.text.id}>
                  <label className="flex min-h-[var(--target)] min-w-0 items-center gap-3 py-1 text-sm">
                    <input type="checkbox" name="dispensing" value={x.text.id} disabled={!may(x)} defaultChecked={chosen.includes(x)} className="size-5 shrink-0 accent-primary"
                      onChange={(e) => setOff(e.target.checked ? off.filter((id) => id !== x.text.id) : [...off, x.text.id])} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{x.name}<span className="block text-xs text-muted-foreground">{held(x) ? BLOCKER_LABEL[x.blocker!] : x.asks ? "Belum dijawab: dioles atau diminum?" : x.printed > 0 ? `Sudah dicetak ${x.printed} kali` : "Belum dicetak"}</span></span>
                  </label>
                  {x.asks && !held(x) && <Link href={`/apotek/serahkan/${x.text.id}`} prefetch={false} aria-label={`Jawab untuk ${x.name}`} className="ml-8 inline-flex min-h-[var(--target)] items-center text-sm font-medium text-primary no-underline hover:underline">Jawab di Rincian Penyerahan</Link>}
                </li>
              ))}
            </ul>
          </FormRow>
          <FormRow label="Ukuran kertas">
            <FormSegmented aria-label="Ukuran kertas" value={size} onValueChange={(v) => saveLabelSize(v as LabelSize)} options={Object.entries(LABEL_SIZES).map(([value, x]) => ({ value, label: x.name }))} />
          </FormRow>
          <FormRow label="Hasil cetak" help={chosen.length > 0 && papers > chosen.length ? `${chosen.length} etiket di ${papers} lembar: ada teks yang tidak muat di satu lembar.` : undefined}>
            {chosen.length > 0 ? <LabelStickers preview labels={chosen.map((x) => x.text)} onCount={setPapers} /> : <p className="m-0 text-sm text-muted-foreground">Belum ada etiket yang dipilih.</p>}
          </FormRow>
        </FormSection>
        <FormNotice answer={s} />
        <FormFoot>
          {s.ok && <Button type="button" variant="outline" onClick={() => window.print()}>Buka Dialog Cetak</Button>}
          <SubmitButton aria-disabled={chosen.length === 0} pendingLabel="Menyiapkan…"><Printer aria-hidden="true" /> {chosen.length > 1 ? `Cetak ${chosen.length} Etiket` : "Cetak Etiket"}</SubmitButton>
        </FormFoot>
      </form>
    </FormColumns>
  );
}
