"use client";
// Unggah Bukti and the decision on the newest file (UX-58). Tandai Disetujui is the one
// prominent action; Tolak and Cabut ask for a reason first.
import { ContextFields } from "../../../components/context-fields";
import type { RenderedContext } from "../../../modules/org/context/context";
import { useActionState, useState } from "react";
import { Button } from "../../../components/ui/button";
import { FileInput } from "../../../components/ui/file-input";
import { Field } from "../../../components/ui/field";
import { SubmitButton } from "../../../components/ui/submit-button";
import { decideAction, type EvidenceState, uploadAction } from "./actions";
import { FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";

// `prominent`: the view's one tinted action while the item has no evidence yet (otherwise Tandai Disetujui is).
export function UploadForm({ obligationKey, ctx, prominent }: { obligationKey: string; ctx: RenderedContext; prominent: boolean }) {
  const [state, action] = useActionState<EvidenceState, FormData>(uploadAction, {});
  const [open, setOpen] = useState(false);
  if (!open) return <Button type="button" variant={prominent ? "default" : "secondary"} onClick={() => setOpen(true)} className="justify-self-start max-md:w-full">Unggah Bukti</Button>;
  return (
    <form action={action} className="grid min-w-0 gap-4">
      <input type="hidden" name="key" value={obligationKey} />
      <ContextFields ctx={ctx} />
      <Field label="Bukti (PDF, PNG atau JPEG, maks. 5 MB)">
        {(c) => <FileInput {...c} name="file" accept="application/pdf,image/png,image/jpeg" required />}
      </Field>
      <Field label="Disusun oleh">
        {(c) => <FormInput {...c} lock="letters" name="expert" required minLength={2} maxLength={120} placeholder="Nama konsultan, akuntan atau penasihat" />}
      </Field>
      <Field label="Tanggal dokumen">{(c) => <FormDatePicker {...c} name="date" required />}</Field>
      <FormNotice answer={state} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton pendingLabel="Mengunggah…">Unggah</SubmitButton>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Batal</Button>
      </div>
    </form>
  );
}

export function DecideForm({ obligationKey, itemId, fileId, approved, ctx }: { obligationKey: string; itemId: string; fileId: string; approved: boolean; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<EvidenceState, FormData>(decideAction, {});
  const [mode, setMode] = useState<"none" | "rejected" | "revoked">("none");
  return (
    <form action={action} className="grid min-w-0 gap-3">
      <input type="hidden" name="key" value={obligationKey} />
      <ContextFields ctx={ctx} />
      <input type="hidden" name="item" value={itemId} />
      <input type="hidden" name="file" value={fileId} />
      {mode !== "none" && (
        <label className="grid min-w-0 max-w-xl gap-1">
          <span className="text-sm font-medium text-foreground">{mode === "rejected" ? "Alasan penolakan" : "Alasan pencabutan"}</span>
          <textarea name="reason" required minLength={3} maxLength={500} rows={3} placeholder={mode === "rejected" ? "Tulis alasan penolakan" : "Tulis alasan pencabutan"} className={FIELD_TEXTAREA} />
        </label>
      )}
      {mode === "none" && !approved && (
        <label className="grid min-w-0 content-start gap-1">
          <span className="font-semibold">Berlaku sampai (opsional)</span>
          <FormDatePicker name="valid" aria-describedby={`${itemId}-valid`}  />
          <span id={`${itemId}-valid`} className="text-xs text-[var(--label-2)]">Kosongkan untuk masa berlaku bawaan kewajiban ini.</span>
        </label>
      )}
      <FormNotice answer={state} />
      <div className="flex flex-wrap gap-2">
        {mode === "none" ? (
          approved ? (
            <Button type="button" variant="destructive" onClick={() => setMode("revoked")}>Cabut Persetujuan</Button>
          ) : (
            <>
              <SubmitButton name="decision" value="approved">Tandai Disetujui</SubmitButton>
              <Button type="button" variant="plain" onClick={() => setMode("rejected")}>Tolak</Button>
            </>
          )
        ) : (
          <>
            <Button type="submit" name="decision" value={mode} variant="destructive" disabled={pending}>{mode === "rejected" ? "Tolak" : "Cabut"}</Button>
            <Button type="button" variant="plain" onClick={() => setMode("none")}>Batal</Button>
          </>
        )}
      </div>
    </form>
  );
}
