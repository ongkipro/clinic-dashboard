"use client";
// The cash of a counted shift (P13; rulebook 38, 85): Bagi Uang (what goes to the bank and to petty cash, who receives it, what stays as the next float) and the
// explanation asked after a rejection once the money was divided or the next shift opened. Typed values survive a refusal; a new key per answer (n).
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { rp } from "../labels";
import { countAction, handOverAction, type ShiftState } from "./actions";
import { typedAmount } from "../../../../lib/form";


/** counted: what the shift counted; null while a second person counts first, who must not learn it here. */
export function HandOverForm({ ctx, shift, counted, second, receivers }: { ctx: RenderedContext; shift: string; counted: number | null; second: boolean; receivers: { id: string; name: string }[] }) {
  const [s, act] = useActionState<ShiftState, FormData>(handOverAction, {});
  const v = s.values ?? {};
  const [bank, setBank] = useState(v.to_bank ?? "");
  const [petty, setPetty] = useState(v.to_petty ?? "");
  const [again, setAgain] = useState(v.counted_again ?? "");
  const all = second ? (again.trim() ? typedAmount(again) : null) : counted;
  const left = all === null ? null : all - typedAmount(bank) - typedAmount(petty);
  const out = typedAmount(bank) + typedAmount(petty) > 0;
  return (
    <form action={act} key={`h${s.n ?? 0}`} aria-label="Bagi uang shift" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="shift" value={shift} />
      {second && (
        <Field label="Hitungan Anda (Rp)" help="Selisihnya di atas batas, jadi orang kedua menghitung semua uang di laci dulu.">
          {(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="counted_again" value={again} onChange={(e) => setAgain(e.target.value)} placeholder="Masukkan total tunai di laci" required className="tabular-nums" />}
        </Field>
      )}
      <Field label="Untuk disetor ke bank (Rp)">
        {(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="to_bank" value={bank} onChange={(e) => setBank(e.target.value)} placeholder="Kosong = Rp0" className="tabular-nums" />}
      </Field>
      <Field label="Masuk kas kecil (Rp)">
        {(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="to_petty" value={petty} onChange={(e) => setPetty(e.target.value)} placeholder="Kosong = Rp0" className="tabular-nums" />}
      </Field>
      {out && (
        <Field label="Diterima oleh" help="Orang yang membawa atau menyimpan uangnya.">
          {(c) => (
            <FormCombobox {...c} name="received_by" defaultValue={v.received_by ?? ""} required searchPlaceholder="Cari nama staf…">
              <option value="">Pilih penerima</option>
              {receivers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </FormCombobox>
          )}
        </Field>
      )}
      <Field label="Catatan" optional>{(c) => <input {...c} name="note" maxLength={300} defaultValue={v.note ?? ""} placeholder="Contoh: disetor besok pagi" className={FIELD_INPUT} />}</Field>
      <p aria-live="polite" className="m-0 text-sm font-semibold tabular-nums [overflow-wrap:anywhere]">
        {left === null ? "Hitung dulu semua uang di laci." : left < 0 ? `Melebihi uang yang dihitung sebesar ${rp(-left)}` : `Tetap di laci untuk shift berikutnya ${rp(left)}`}
      </p>
      <FormNotice answer={s} />
      <SubmitButton pendingLabel="Memproses…" aria-disabled={left === null || left < 0} className="w-full">Simpan Pembagian Uang</SubmitButton>
    </form>
  );
}

// The same amount goes again with a fuller reason: the money is no longer in the drawer as it was.
export function ExplainForm({ ctx, shift, counted }: { ctx: RenderedContext; shift: string; counted: number }) {
  const [s, act] = useActionState<ShiftState, FormData>(countAction, {});
  return (
    <form action={act} key={`e${s.n ?? 0}`} aria-label="Jelaskan selisih" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="shift" value={shift} /><input type="hidden" name="counted_cash" value={String(counted)} />
      <Field label="Penjelasan selisih" help={`Jumlah hitungan tetap ${rp(counted)}, karena uangnya sudah dibagi atau shift berikutnya sudah dibuka.`}>
        {(c) => <textarea {...c} name="reason" rows={3} maxLength={500} defaultValue={s.values?.reason ?? ""} required placeholder="Tulis apa yang terjadi, selengkap mungkin" className={`${FIELD_INPUT} py-2`} />}
      </Field>
      <FormNotice answer={s} />
      <SubmitButton pendingLabel="Memproses…" className="w-full">Kirim Penjelasan</SubmitButton>
    </form>
  );
}
