"use client";
// Lengkapi Data: what a caller or an online patient was not asked yet, in one form at the top of the profile (the badge "Data belum lengkap"
// of Hari Ini and Antrean leads here). Only the open questions are shown. A question may stay open; the NIK goes through its own command.
// Its button is not the prominent one: that is Buat Janji in the header, one on a page.
// The answer stays on the page after the last question is answered. Two idempotency keys: they rotate after a known answer.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { NO_OCCUPATION, NOT_FILLED } from "../../../../modules/patients/empty";
import type { PatientEdit } from "../../../../modules/patients/patients";
import { useFocusBack } from "../_components/focus";
import { GuardianFields } from "../_components/guardian-fields";
import { completeAction, type EditState } from "./actions";
import { EDUCATION, MARITAL, RELIGION } from "./labels";

const three = () => ({ data: crypto.randomUUID(), nik: crypto.randomUUID(), guardian: crypto.randomUUID() });

export function CompleteData({ ctx, patient, before, missing, nik }: { ctx: RenderedContext; patient: string; before: PatientEdit; missing: string[]; nik: boolean }) {
  const [s, act, pending] = useActionState<EditState, FormData>(completeAction, {});
  const [keys, setKeys] = useState(three);
  const [seen, setSeen] = useState(0);
  if ((s.n ?? 0) !== seen) {
    setSeen(s.n ?? 0);
    if (!s.keep) setKeys(three());
  }
  const at = useFocusBack(s.n ?? 0);
  if (missing.length === 0) return s.ok ? <FormNotice answer={{ ok: `${s.ok} Data pasien sudah lengkap.` }} /> : null;
  const v = s.values ?? {};
  const needsGuardian = missing.includes("wali");
  const hasOther = missing.some((m) => m !== "wali");
  const choice = (label: string, name: "religion" | "education" | "marital_status", map: Record<string, string>) => before[name] === NOT_FILLED && (
    <Field label={label}>
      {(c) => (
        <FormSelect {...c} name={name} defaultValue={v[name] ?? ""}>
          <option value="">Belum ditanyakan</option>
          {Object.entries(map).filter(([k]) => k !== NOT_FILLED).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </FormSelect>
      )}
    </Field>
  );
  return (
    <form ref={at} action={act} key={`l${s.n ?? 0}`} tabIndex={-1} aria-label="Lengkapi data pasien" data-slot="data-kurang" className="@container grid w-full min-w-0 gap-4 rounded-[var(--radius-group)] border border-border p-4">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="key" value={keys.data} />
      <input type="hidden" name="key_nik" value={keys.nik} />
      <input type="hidden" name="key_guardian" value={keys.guardian} />
      <input type="hidden" name="patient" value={patient} />
      <input type="hidden" name="before" value={JSON.stringify(before)} />
      <div className="grid gap-1">
        <h3 className="m-0 text-sm font-semibold text-foreground">Lengkapi data pasien</h3>
        <p className={FIELD_HINT}>Tanyakan saat pasien datang. Yang belum dijawab boleh dikosongkan dan diisi nanti.</p>
      </div>
      {needsGuardian && (
        <div className="grid min-w-0 gap-3">
          <div className="grid gap-1">
            <h4 className="m-0 text-sm font-medium text-foreground">Wali</h4>
            <p className={FIELD_HINT}>Wajib untuk pasien di bawah 18 tahun.</p>
          </div>
          <GuardianFields values={v} />
        </div>
      )}
      {hasOther && (
        <div className="grid min-w-0 items-start gap-4 @min-[30rem]:grid-cols-2 @min-[56rem]:grid-cols-3">
          {nik && <Field label="NIK (16 angka, dari KTP atau KK)">{(c) => <FormInput {...c} lock="digitCode" maxLength={16} name="nik" placeholder="Contoh: 3171012345670001" autoComplete="off" />}</Field>}
          {choice("Agama", "religion", RELIGION)}
          {NO_OCCUPATION.includes(before.occupation) && <Field label="Pekerjaan">{(c) => <FormInput {...c} lock="letters" name="occupation" defaultValue={v.occupation ?? ""} placeholder="Contoh: karyawan swasta" autoComplete="off" />}</Field>}
          {choice("Pendidikan", "education", EDUCATION)}
          {choice("Status perkawinan", "marital_status", MARITAL)}
          {!before.address && <Field label="Alamat (opsional)">{(c) => <input {...c} className={FIELD_INPUT} name="address" defaultValue={v.address ?? ""} maxLength={300} placeholder="Masukkan alamat lengkap" autoComplete="off" />}</Field>}
        </div>
      )}
      <FormNotice answer={s} />
      <FormFoot><Button type="submit" variant="outline" disabled={pending} aria-disabled={pending}>Simpan Data</Button></FormFoot>
    </form>
  );
}
