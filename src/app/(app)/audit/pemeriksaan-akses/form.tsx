"use client";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { checkAction, type CheckState } from "./actions";

// The idempotency key: a new one after each known answer.
function KeyField() {
  const [key] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={key} />;
}

export function CheckForm({ ctx, month, label, again }: { ctx: RenderedContext; month: string; label: string; again: boolean }) {
  const [s, act] = useActionState<CheckState, FormData>(checkAction, {});
  return (
    <form action={act} aria-label={`Catat pemeriksaan ${label}`} className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><KeyField key={s.n ?? 0} /><input type="hidden" name="month" value={month} />
      <FormNotice answer={s} />
      <FormSection title="Catat pemeriksaan" description="Setelah semua baris di atas Anda lihat. Tanggal dan nama Anda tercatat otomatis."
        foot={<FormFoot note={again ? "Bulan ini sudah pernah diperiksa. Catatan baru menambah riwayat." : undefined}><SubmitButton>Sudah Diperiksa</SubmitButton></FormFoot>}>
        <Field label="Catatan" optional help="Tulis yang perlu ditanyakan ke staf. Jangan tulis keluhan atau hasil pemeriksaan pasien.">
          {(c) => <textarea {...c} name="note" placeholder="Contoh: tanyakan alasan akses pada malam hari" maxLength={500} rows={3} defaultValue={s.note ?? ""} className={FIELD_TEXTAREA} />}
        </Field>
      </FormSection>
    </form>
  );
}
