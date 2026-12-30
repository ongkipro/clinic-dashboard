"use client";
// The owner's decision on what a person who left still owes: received and waived together are the whole debt; less only while they can still earn.
import { useActionState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../../components/templates/form-page";
import { Field } from "../../../../../components/ui/field";
import { FormDatePicker } from "../../../../../components/ui/form-date";
import { FormInput } from "../../../../../components/ui/form-input";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormSelect } from "../../../../../components/ui/form-select";
import { FIELD_TEXTAREA } from "../../../../../components/ui/form-styles";
import { Key } from "../../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { ConfirmSubmit } from "../../../kasir/confirm";
import { decideDebtAction, type KomisiState } from "../../actions";
import { rp } from "../../labels";
import { DEBT_METHOD } from "../../piutang";
import { typedAmount } from "../../../../../lib/form";

const amount = (s: FormDataEntryValue | null | undefined) => typedAmount(String(s ?? ""));

export function DebtForm({ ctx, id, staff, owed, since, today, later }: { ctx: RenderedContext; id: string; staff: string; owed: number; since: string; today: string; later: boolean }) {
  const [s, act, pending] = useActionState<KomisiState, FormData>(decideDebtAction, {});
  const v = s.values ?? {};
  // The rest is worked out in the question, so nothing is final before it was read.
  const ask = (f: FormData) => {
    const [a, b] = [amount(f.get("collected")), amount(f.get("waived"))];
    if (a + b === 0 || a + b > owed) return null; // the answer says why
    const rest = owed - a - b;
    return [`Catat keputusan untuk ${staff}?`, a > 0 && `Diterima ${rp(a)}.`, b > 0 && `Dihapuskan ${rp(b)}.`, rest > 0 && `Sisa ${rp(rest)} tetap menjadi utang.`, "Keputusan ini tidak bisa diubah."].filter(Boolean).join(" ");
  };
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label={`Keputusan piutang ${staff}`} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="receivable" value={id} /><input type="hidden" name="seen" value={owed} />
      <FormSection title={`Sisa utang ${rp(owed)}`} description={later ? "Isi yang diterima dan yang dihapuskan. Sisanya boleh ditunda dan dipotong dari komisi cicilan berikutnya." : "Yang diterima dan yang dihapuskan harus sama dengan sisa utang."}
        foot={<><FormNotice answer={s} /><FormFoot note="Uang yang diterima masuk ke bank atau kas kecil, tidak ke laci kasir."><ConfirmSubmit label="Catat Keputusan" variant="default" ask={ask} pending={pending} /></FormFoot></>}>
        <Field label="Diterima (Rp)" help="Kosongkan bila tidak ada uang yang diterima.">{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="collected" defaultValue={v.collected ?? ""} placeholder="Contoh: 500.000" className="tabular-nums" />}</Field>
        <Field label="Cara diterima" help="Dipotong dari gaji hanya mencatat potongan yang sudah dilakukan di penggajian klinik.">{(c) => (
          <FormSelect {...c} name="method" defaultValue={v.method ?? ""}>
            <option value="">Pilih cara</option>
            {Object.entries(DEBT_METHOD).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Tanggal diterima">{(c) => <FormDatePicker {...c} name="received_on" defaultValue={v.received_on ?? ""} min={since} max={today} />}</Field>
        <Field label="Nomor bukti">{(c) => <FormInput {...c} name="reference" maxLength={40} defaultValue={v.reference ?? ""} placeholder="Contoh: TRF-120" />}</Field>
        <Field label="Dihapuskan (Rp)" help="Kosongkan bila tidak ada yang dihapuskan.">{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="waived" defaultValue={v.waived ?? ""} placeholder="Contoh: 100.000" className="tabular-nums" />}</Field>
        <Field label="Alasan" help="Wajib bila ada yang dihapuskan.">{(c) => <textarea {...c} name="reason" rows={2} maxLength={500} defaultValue={v.reason ?? ""} placeholder="Contoh: Kesepakatan saat staf keluar" className={FIELD_TEXTAREA} />}</Field>
      </FormSection>
    </form>
  );
}
