"use client";
// The forms of Perpanjang Paket (P18): one cause at a time, and Pulihkan Sesi for a package that already ended.
import { type ChangeEvent, useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import { FormDateRangePicker } from "../../../../components/ui/form-date-range";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { PackageExtensionPage } from "../../../../modules/packages/extension";
import { useKept } from "../kept";
import { day, rp } from "../labels";
import type { PaketState } from "./actions";
import { extendAction, restoreAction } from "./extension-actions";

type Kept = ReturnType<typeof useKept>;
const Reason = ({ kept, placeholder }: { kept: Kept; placeholder: string }) => (
  <Field label="Alasan" help="Tersimpan di riwayat paket. Jangan tulis keluhan atau diagnosis.">
    {(c) => <textarea {...c} name="reason" rows={2} minLength={3} maxLength={500} required {...kept("reason")} placeholder={placeholder} className={`${FIELD_INPUT} py-2`} />}
  </Field>
);
const Lost = ({ kept, min, max }: { kept: Kept; min: string; max: string }) => {
  const [from, until] = [kept("from"), kept("until")];
  const typed = (value: string) => ({ target: { value } }) as ChangeEvent<HTMLInputElement>;
  return (
    <Field label="Tanggal tidak dapat dilayani" help={`Tanggal awal dan akhir ikut dihitung. Paling akhir ${day(max)}.`}>
      {(c) => <FormDateRangePicker {...c} typed fromName="from" toName="until" required min={min} max={max} value={{ from: from.value, to: until.value }} onValueChange={(p) => { from.onChange(typed(p.from)); until.onChange(typed(p.to)); }} />}
    </Field>
  );
};
const KIND = { patient: "Permintaan pasien", clinic: "Klinik tidak dapat melayani", medical: "Alasan dokter" } as const;
type Kind = keyof typeof KIND;

export function ExtendForm({ ctx, d }: { ctx: RenderedContext; d: PackageExtensionPage }) {
  const [s, act] = useActionState<PaketState, FormData>(extendAction, {});
  const kept = useKept(s);
  const kinds = (Object.keys(KIND) as Kind[]).filter((k) => d[k].available);
  const [picked, pick] = useState<Kind | null>(null);
  const kind = picked && kinds.includes(picked) ? picked : kinds[0];
  if (!kind) return s.ok || s.error ? <FormNotice answer={s} /> : null; // the answer of the last possible extension stays readable
  return (
    <form action={act} key={`e${s.n ?? 0}`} aria-label="Perpanjang paket" className="min-w-0">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="package" value={d.id} /><input type="hidden" name="kind" value={kind} />
      <FormSection title="Perpanjang paket" description={`Hari terakhir sekarang ${day(d.last_day)}. Paket dapat dipakai sampai hari itu berakhir.`}
        foot={<FormFoot note="Tanggal lama tetap tersimpan di riwayat."><SubmitButton>Perpanjang Paket</SubmitButton></FormFoot>}>
        {kinds.length > 1 && (
          <FormRow label="Sebab"><FormSegmented aria-label="Sebab perpanjangan" value={kind} onValueChange={(v) => pick(v as Kind)} options={kinds.map((k) => ({ value: k, label: KIND[k] }))} /></FormRow>
        )}
        {kind === "clinic" ? <Lost kept={kept} min={d.sold_on} max={d.today} /> : (
          <Field label="Tambahan hari" help={kind === "patient" ? `Paling lama ${d.patient.limit} hari, satu kali untuk satu paket.` : `Hari terakhir paling lama ${day(d.medical.until)}.`}>
            {(c) => <FormInput {...c} name="days" lock="digits" maxLength={4} required {...kept("days")} placeholder="Contoh: 30" className="tabular-nums" />}
          </Field>
        )}
        {kind === "medical" && (
          <Field label="Dokter yang memberi alasan">
            {(c) => <FormCombobox {...c} name="doctor" {...kept("doctor", "", d.medical.doctors)} searchPlaceholder="Cari dokter…"><option value="">Pilih dokter</option>{d.medical.doctors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FormCombobox>}
          </Field>
        )}
        <Reason kept={kept} placeholder={kind === "clinic" ? "Contoh: alat rusak, cabang tutup" : kind === "medical" ? "Contoh: dokter meminta jeda perawatan" : "Contoh: pasien ke luar kota"} />
        <FormNotice answer={s} className="mx-[16px] mb-4 min-[700px]:mx-[24px]" />
      </FormSection>
    </form>
  );
}

export function RestoreForm({ ctx, d }: { ctx: RenderedContext; d: PackageExtensionPage }) {
  const [s, act] = useActionState<PaketState, FormData>(restoreAction, {});
  const kept = useKept(s);
  const r = d.restore;
  if (!r.available) return s.ok || s.error ? <FormNotice answer={s} /> : null; // a refusal too: it refreshes the page, and the form with it is gone
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Pulihkan sesi" className="min-w-0">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="package" value={d.id} />
      <input type="hidden" name="sessions" value={r.sessions} /><input type="hidden" name="value" value={r.value} />
      <FormSection title="Pulihkan sesi" description="Untuk pasien yang tidak dapat dilayani karena klinik, sehingga sesinya kedaluwarsa. Dibayar dari saldo yang masuk saat paket berakhir."
        foot={<FormFoot note={`Saldo pasien berkurang ${rp(r.value)}.`}><SubmitButton pendingLabel="Memulihkan…">{`Pulihkan ${r.sessions} Sesi`}</SubmitButton></FormFoot>}>
        <FormRow label="Sesi yang kembali" help={r.sessions < r.closed_sessions ? "Sebagian saldo sudah dipakai, jadi tidak semua sesi dapat kembali." : undefined}>
          <span className="text-sm font-medium tabular-nums">{`${r.sessions} dari ${r.closed_sessions} sesi · ${rp(r.value)}`}</span>
        </FormRow>
        <Lost kept={kept} min={d.sold_on} max={d.last_day} />
        <Reason kept={kept} placeholder="Contoh: alat rusak, cabang tutup" />
        <FormNotice answer={s} className="mx-[16px] mb-4 min-[700px]:mx-[24px]" />
      </FormSection>
    </form>
  );
}
