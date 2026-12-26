"use client";
// Unduh, Sudah Diturunkan and Hentikan (CF-11). A download names its place first: when the patient takes the consent back, the clinic knows what to take down.
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { type Place, PLACES } from "../../../../modules/clinical/results/words";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { useSaid, useTyped } from "../../keluhan/typed";
import { PaperSheet } from "../../pelimpahan/forms";
import type { PaperState } from "../../pelimpahan/run";
import { resultDownAction, stopResultAction, type TakeState, takeResultAction } from "./actions";

export function TakeForm({ ctx, id, places, name }: { ctx: RenderedContext; id: string; places: Place[]; name: string }) {
  const { s, act, typed } = useTyped<TakeState>(takeResultAction);
  return (
    <div className="grid min-w-0 justify-items-start gap-2">
      <FormSheet label="Unduh" buttonLabel={`Unduh gambar ${name}`} note="Tulis dulu di mana gambar akan dipasang. Bila izin dicabut, daftar ini yang dipakai untuk menurunkannya." answer={s}>{(key, fresh) => (
        <form action={act} aria-label={`Unduh gambar ${name}`} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />{key}<input type="hidden" name="result" value={id} />
          <Field label="Tempat" help="Hanya tempat yang diizinkan pasien.">{(c) => (
            <FormSelect {...c} name="place" required defaultValue={typed("place", places.length === 1 ? places[0] : "")}>
              <option value="" disabled>Pilih tempat</option>
              {places.map((p) => <option key={p} value={p}>{PLACES[p]}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Dipasang di">{(c) => <input {...c} name="note" required minLength={3} maxLength={200} defaultValue={typed("note")} placeholder="Contoh: Instagram klinik, unggahan minggu ini" className={FIELD_INPUT} />}</Field>
          {fresh && <FormNotice answer={s} />}
          <SheetButtons save="Catat Tempat" />
        </form>
      )}</FormSheet>
      {s.href && <Button asChild variant="outline"><a href={s.href} download="hasil-perawatan.jpg" className="no-underline">Unduh Gambar</a></Button>}
    </div>
  );
}
export function DownForm({ ctx, use, name, from }: { ctx: RenderedContext; use: string; name: string; from: "patient" | "list" }) {
  const [s, act] = useActionState<PaperState, FormData>(useSaid(resultDownAction), {});
  return (
    <form action={act} aria-label={`Sudah diturunkan: ${name}`} className="grid min-w-0 justify-items-start gap-1">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="use" value={use} /><input type="hidden" name="from" value={from} />
      <SubmitButton variant="outline">Sudah Diturunkan</SubmitButton>
      {s.error && <FormNotice answer={s} />}
    </form>
  );
}
export function StopForm({ ctx, id, name }: { ctx: RenderedContext; id: string; name: string }) {
  return (
    <PaperSheet ctx={ctx} action={stopResultAction} label="Hentikan" name={`Hentikan gambar ${name}`} save="Hentikan Gambar" note="Gambar ini tidak ditampilkan dan tidak dapat diunduh lagi. Izin untuk gambar lain tetap." hidden={{ result: id }}>
      {(typed) => <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} defaultValue={typed("reason")} placeholder="Contoh: Pasien berubah pikiran" className={FIELD_INPUT} />}</Field>}
    </PaperSheet>
  );
}
