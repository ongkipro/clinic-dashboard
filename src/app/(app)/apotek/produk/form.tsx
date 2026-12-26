"use client";
// Serahkan Produk (P3B): the four checks in a sheet, and who took it when that is not the patient. Nothing may stay unticked: an exception is the pharmacist's.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { useAnnounce } from "../../../../components/ui/announcer";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { Check } from "../../../../modules/pharmacy/checks";
import { handOverCosmeticAction, type PharmacyFormState } from "../actions";
import { ReceiverFields, useTaker } from "../receiver";

const ASK: [Check, string][] = [
  ["identity", "Nama atau nomor tagihan pasien cocok"], ["allergy", "Alergi dan kondisi kulit sudah ditanyakan, tidak ada yang menghalangi"],
  ["label", "Barang, jumlah, dan tanggal kedaluwarsa sudah diperiksa"], ["counselling", "Cara pakai dan simpan di kemasan sudah dijelaskan"],
];
export function CosmeticForm({ ctx, dispensing, name, patient, allergy, batches }: { ctx: RenderedContext; dispensing: string; name: string; patient: string; allergy: string; batches: string | null }) {
  const announce = useAnnounce();
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const taker = useTaker();
  const [s, act] = useActionState<PharmacyFormState, FormData>(async (p, f) => {
    const r = await handOverCosmeticAction(p, f);
    if (r.ok) announce(`${name} diserahkan. Stok sudah berkurang.`);
    return r;
  }, {});
  return (
    <FormSheet label="Serahkan" buttonLabel={`Serahkan ${name}, ${patient}`} answer={s} note={`${name} untuk ${patient}. ${allergy}.${batches ? ` Ambil batch ${batches}.` : ""}`}>{(key, fresh) => (
      <form action={act} key={`k${s.n ?? 0}`} aria-label={`Serahkan ${name}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="dispensing" value={dispensing} />
        <fieldset className="m-0 grid min-w-0 gap-0 border-0 p-0">
          <legend className="mb-1 text-base font-semibold text-foreground">Empat cek</legend>
          {ASK.map(([c, label]) => (
            <label key={c} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 py-1 text-sm">
              <input type="checkbox" name={`c:${c}`} defaultChecked={!!checked[c]} onChange={(e) => setChecked({ ...checked, [c]: e.target.checked })} className="size-5 shrink-0 accent-primary" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
            </label>
          ))}
        </fieldset>
        <ReceiverFields {...taker} wrong={s.fields} />
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Serahkan" />
      </form>
    )}</FormSheet>
  );
}
