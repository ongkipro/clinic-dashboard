"use client";
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { checkAction, type CheckState } from "./actions";

export function CheckForm({ ctx, month, label, again }: { ctx: RenderedContext; month: string; label: string; again: boolean }) {
  const [s, act] = useActionState<CheckState, FormData>(checkAction, {});
  return (
    <form action={act} aria-label={`Catat pemeriksaan ${label}`} className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="month" value={month} />
      <FormNotice answer={s} />
      <FormSection title="Catat pemeriksaan" description="Tanggal dan nama Anda tercatat otomatis."
        foot={<FormFoot note={again ? "Bulan ini sudah pernah diperiksa. Catatan baru menambah riwayat." : undefined}><SubmitButton>Sudah Diperiksa</SubmitButton></FormFoot>}>
        <Field label="Catatan" optional help="Tulis yang perlu ditanyakan ke staf. Jangan tulis keluhan atau hasil pemeriksaan pasien.">
          {(c) => <textarea {...c} name="note" placeholder="Contoh: tanyakan alasan akses pada malam hari" maxLength={500} rows={3} defaultValue={s.note ?? ""} className={FIELD_TEXTAREA} />}
        </Field>
      </FormSection>
    </form>
  );
}
