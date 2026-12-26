"use client";
// Catatan Internal of a chat (VF-1): for the colleagues only. It stands in its own card, away from the composer, and is saved, never sent.
import { useActionState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FIELD_HINT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { noteAction } from "./answer-actions";

export function NoteForm({ ctx, conversation }: { ctx: RenderedContext; conversation: string }) {
  const [s, act, pending] = useActionState(noteAction, {});
  return (
    <form action={act} key={s.n ?? 0} aria-label="Tulis catatan internal" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="conversation" value={conversation} />
      <label htmlFor="catatan-internal" className={FIELD_LABEL}>Catatan untuk rekan kerja</label>
      <textarea id="catatan-internal" name="note" rows={2} maxLength={500} required defaultValue={s.values?.note ?? ""} placeholder="Contoh: minta ditelepon sore" aria-describedby="catatan-internal-h" className={FIELD_TEXTAREA} />
      <p id="catatan-internal-h" className={FIELD_HINT}>Hanya dibaca staf, tidak pernah dikirim ke pasien. Catatan medis ditulis di rekam medis.</p>
      <FormNotice answer={s} />
      <SubmitButton variant="outline" size="sm" aria-disabled={pending} className="justify-self-start">Simpan Catatan</SubmitButton>
    </form>
  );
}
