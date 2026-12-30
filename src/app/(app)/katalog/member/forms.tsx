"use client";
// Buat Level and Tutup Level (MF-5).
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormFoot, FormGuide, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { createLevelAction, endLevelAction, type LevelState } from "./actions";

export function LevelForm({ ctx, treatments }: { ctx: RenderedContext; treatments: { id: string; name: string }[] }) {
  const [s, act] = useActionState<LevelState, FormData>(createLevelAction, {});
  const [scope, setScope] = useState("all");
  const id = useId();
  const v = (k: string) => s.values?.[k]?.[0], e = s.fields ?? {};
  return (
    <form action={act} noValidate aria-label="Buat level member" className="grid min-w-0 gap-4" key={`l${s.n ?? 0}`}>
      <ContextFields ctx={ctx} /><Key />
      <FormColumns side={<FormGuide title="Sebelum disimpan" items={["Syarat level tidak bisa diubah setelah disimpan, karena pasien sudah membayar untuk syarat itu. Untuk syarat lain, buat level baru.", "Obat dan produk tidak mendapat potongan member.", "Potongan member tidak digabung dengan promo atau diskon lain di baris yang sama."]} />}>
      <FormSection title="Level" stacked
        foot={<FormFoot><Button asChild variant="outline"><Link href="/katalog/member" className="no-underline">Batal</Link></Button><SubmitButton pendingLabel="Menyimpan…">Simpan Level</SubmitButton></FormFoot>}>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[32em]:grid-cols-2">
          <Field label="Nama level" error={e.name}>{(c) => <FormInput {...c} name="name" maxLength={40} defaultValue={v("name")} placeholder="Contoh: Gold" required />}</Field>
          <Field label="Deposit (Rp)" help="Masuk ke Saldo pasien." error={e.deposit}>{(c) => <FormInput {...c} name="deposit" lock="rupiah" preview="rupiah" defaultValue={v("deposit")} placeholder="Contoh: 5.000.000" required className="tabular-nums" />}</Field>
          <Field label="Potongan (%)" help="Untuk tiap tindakan yang ditagih." error={e.percent}>{(c) => <FormInput {...c} name="percent" lock="digits" maxLength={2} defaultValue={v("percent")} placeholder="Contoh: 10" required className="tabular-nums" />}</Field>
          <Field label="Masa member (hari)" help="Dihitung sejak deposit diterima." error={e.days}>{(c) => <FormInput {...c} name="days" lock="digits" maxLength={4} defaultValue={v("days") ?? "365"} placeholder="Contoh: 365" required className="tabular-nums" />}</Field>
        </div>
        <div className="grid min-w-0 max-w-md gap-2">
          <span id={`${id}-s`} className="text-sm font-medium">Berlaku untuk</span>
          <FormSegmented name="scope" value={scope} onValueChange={setScope} aria-labelledby={`${id}-s`} options={[{ value: "all", label: "Semua tindakan" }, { value: "some", label: "Tindakan tertentu" }]} />
        </div>
        {scope === "some" && (
          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className="sr-only">Tindakan yang mendapat potongan</legend>
            <div className="grid max-h-72 min-w-0 auto-rows-max grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-3 overflow-y-auto rounded-lg border border-border bg-background px-3 py-1">
              {treatments.map((x) => (
                <label key={x.id} className="flex min-h-[var(--target)] min-w-0 items-center gap-2.5 py-1 text-sm">
                  <input type="checkbox" name="itemIds" value={x.id} defaultChecked={s.values?.itemIds?.includes(x.id)} className="size-4 shrink-0 accent-[var(--tint)]" />
                  <span className="[overflow-wrap:anywhere]">{x.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <FormNotice answer={s} />
      </FormSection>
      </FormColumns>
    </form>
  );
}

export function EndLevel({ ctx, level, name }: { ctx: RenderedContext; level: string; name: string }) {
  const [s, act, pending] = useActionState<LevelState, FormData>(endLevelAction, {});
  return (
    <form action={act} aria-label={`Tutup level ${name}`} className="grid min-w-0 justify-items-end gap-2">
      <ContextFields ctx={ctx} /><input type="hidden" name="level" value={level} />
      <ConfirmSubmit label="Tutup Level" ariaLabel={`Tutup level ${name}`} pending={pending} variant="outline" ask={`Tutup level ${name}? Pasien baru tidak bisa bergabung lagi. Member yang ada tetap mendapat potongan sampai masanya habis.`} />
      <FormNotice answer={s} />
    </form>
  );
}
