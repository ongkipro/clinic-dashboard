"use client";
// Batalkan Penggabungan (P19): whose each visit or payment is, the computed result, the reason and the button. The result shown belongs to the
// answers it was computed for (`seen`), so the button never does something the officer has not read.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../../components/context-fields";
import { FormColumns, FormFoot, FormRow, FormSection } from "../../../../../../components/templates/form-page";
import { Button } from "../../../../../../components/ui/button";
import { Field } from "../../../../../../components/ui/field";
import { FormNotice } from "../../../../../../components/ui/form-notice";
import { FIELD_TEXTAREA } from "../../../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../../../modules/org/context/context";
import type { MergeView } from "../../../../../../modules/patients/merge/merge";
import { useFocusBack } from "../../../_components/focus";
import { REASON_MAX, REASON_MIN } from "../../model";
import { undoAction, type UndoState } from "./actions";
import { itemName, ROW_NAME, rowDay, rowKey, rp, seenOf } from "./model";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

function Outcome({ o, survivor, merged }: { o: NonNullable<MergeView["outcome"]>; survivor: string; merged: string }) {
  const short = o.short_person === "merged" ? merged : survivor;
  return (
    <dl className="m-0 grid min-w-0 gap-3 text-sm">
      {[[`Saldo kembali ke ${merged}`, rp(o.moved)], [`Saldo tetap di ${survivor}`, rp(o.left)], ["Kekurangan", o.short ? `${rp(o.short)} untuk ${short}` : "Tidak ada"]].map(([k, v]) => (
        <div key={k} className="grid min-w-0 gap-0.5"><dt className="text-muted-foreground [overflow-wrap:anywhere]">{k}</dt><dd className="m-0 font-medium tabular-nums [overflow-wrap:anywhere]">{v}</dd></div>
      ))}
    </dl>
  );
}

export function UndoForm({ ctx, v }: { ctx: RenderedContext; v: MergeView }) {
  const [s, act, pending] = useActionState<UndoState, FormData>(undoAction, {});
  const box = useFocusBack(s.n ?? 0);
  const asked = v.rows!.filter((r) => r.asked);
  const settled = v.rows!.filter((r) => !r.asked);
  const outcome = s.outcome ?? (asked.length ? null : v.outcome!);
  const seen = s.outcome ? s.seen ?? "" : asked.length ? "" : seenOf({});
  const people = [["survivor", v.survivor.name], ["merged", v.merged.name]] as const;
  return (
    <form ref={box} tabIndex={-1} action={act} key={`b${s.n ?? 0}`} aria-label="Batalkan penggabungan" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key />
      <input type="hidden" name="merge" value={v.id} />
      <input type="hidden" name="stamp" value={outcome?.stamp ?? ""} /><input type="hidden" name="seen" value={seen} />
      <FormColumns side={
        <FormSection title="Hasilnya nanti" description={outcome ? "Dihitung dari jawaban terakhir yang dikirim." : "Jawab setiap baris, lalu tekan Hitung."} stacked>
          {outcome && <Outcome o={outcome} survivor={v.survivor.name} merged={v.merged.name} />}
          {outcome && outcome.short > 0 && <p className={muted}>Kekurangan dikirim ke owner untuk diputuskan. Pembatalan tidak menunggu keputusan itu.</p>}
          {v.rows!.some((r) => r.items.some((i) => i.kind === "reserved")) && <p className={muted}>Sesi yang disiapkan untuk orang yang bukan pemilik paketnya kembali ke paket itu.</p>}
          {settled.length > 0 && <p className={muted}>{`${settled.length} catatan lain sudah jelas pemiliknya dan ikut dihitung.`}</p>}
        </FormSection>
      }>
        {asked.length > 0 && (
          <FormSection title="Periksa setiap baris" description="Selama digabung, semuanya tercatat pada satu data. Pilih siapa yang datang atau membayar pada hari itu.">
            {asked.map((r) => {
              const k = rowKey(r);
              const name = `${ROW_NAME[r.kind] ?? "Catatan"} ${rowDay(r)}`;
              return (
                <FormRow key={k} label={name} help={[r.branch, ...r.items.map((i) => `${itemName(i)} ${rp(i.amount)}`)].filter(Boolean).join(" · ")}>
                  <input type="hidden" name="row" value={k} />
                  <fieldset aria-label={name} className="m-0 grid min-w-0 border-0 p-0">
                    {people.map(([who, label]) => (
                      <label key={who} className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-2 text-sm">
                        <input type="radio" name={`who:${k}`} value={who} defaultChecked={s.answers?.[k] === who} className="size-4 shrink-0 accent-primary" />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
                      </label>
                    ))}
                  </fieldset>
                </FormRow>
              );
            })}
          </FormSection>
        )}
        <FormSection title="Batalkan penggabungan" description={`Data ${v.survivor.name} dan ${v.merged.name} menjadi dua pasien lagi.`}
          foot={<FormFoot>
            {asked.length > 0 && <Button type="submit" name="do" value="hitung" variant="outline" aria-disabled={pending}>Hitung</Button>}
            <Button type="submit" name="do" value="batal" variant="destructive" aria-disabled={pending}>Batalkan Penggabungan</Button>
          </FormFoot>}>
          <Field label="Alasan pembatalan" help="Tersimpan di riwayat. Jangan menulis keluhan atau hasil pemeriksaan.">{(c) => (
            <textarea {...c} name="reason" minLength={REASON_MIN} maxLength={REASON_MAX} rows={3} defaultValue={s.reason ?? ""} placeholder="Contoh: dua orang yang berbeda, nomor HP sama" className={FIELD_TEXTAREA} />
          )}</Field>
          {(s.error || s.ok) && <div><FormNotice answer={s} /></div>}
        </FormSection>
      </FormColumns>
    </form>
  );
}
