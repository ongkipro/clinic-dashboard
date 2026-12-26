"use client";
// The mark of a photo (CF-5, 0506): which treatment of the visit, before or after it, left or right; chosen with a new photo, corrected on an old one. And
// Unggah Dokumen (CW-10): a PDF of a skin analyser with its name and date.
import { useActionState, useId } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FileInput } from "../../../../components/ui/file-input";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT_CLINICAL, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { PhotoMoment, PhotoSide, PhotoTreatment } from "../../../../modules/clinical/media/media";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { documentAction, markPhotoAction, type MediaState } from "./actions";
import { type Marked, MOMENT_LABEL, type Photo, SIDE_LABEL, sided } from "./labels";

const MOMENTS = (Object.keys(MOMENT_LABEL) as PhotoMoment[]).map((m) => ({ value: m, label: MOMENT_LABEL[m] }));

export function MarkFields({ treatments, value, onChange, disabled }: { treatments: PhotoTreatment[]; value: Marked | null; onChange: (m: Marked | null) => void; disabled: boolean }) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-3 @min-[36em]:grid-cols-2 @min-[36em]:items-start">
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-t`} className={FIELD_LABEL}>Foto untuk tindakan</label>
        <FormSelect clinical id={`${id}-t`} value={value?.item ?? ""} disabled={disabled} onValueChange={(v) => onChange(v ? { item: v, moment: value?.moment ?? "before" } : null)}>
          <option value="">Tanpa tindakan</option>
          {treatments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </FormSelect>
      </div>
      {value && (
        <div className="grid min-w-0 content-start gap-1">
          <span id={`${id}-m`} className={FIELD_LABEL}>Waktu foto</span>
          <FormSegmented clinical value={value.moment} aria-labelledby={`${id}-m`} disabled={disabled} onValueChange={(v) => { if (v) onChange({ ...value, moment: v as PhotoMoment }); }} options={MOMENTS} />
        </div>
      )}
    </div>
  );
}

export function MarkForm({ ctx, path, photo, treatments, label }: { ctx: RenderedContext; path: string; photo: Photo; treatments: PhotoTreatment[]; label: string }) {
  const [s, act] = useActionState<MediaState, FormData>(markPhotoAction, {});
  const known = photo.plan_item_id && !treatments.some((t) => t.id === photo.plan_item_id) ? [{ id: photo.plan_item_id, name: photo.treatment ?? "Tindakan" }] : [];
  const now = (k: string, stored: string) => s.values?.[k] ?? stored;
  return (
    <Disclosure summary={photo.moment ? "Ubah tanda" : "Tandai"}>
      <form action={act} key={`m${s.n ?? 0}`} aria-label={`Tandai ${label}`} className="grid min-w-0 gap-2 pt-1">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="path" value={path} /><input type="hidden" name="media" value={photo.id} />
        <Field label="Foto untuk tindakan">{(c) => (
          <FormSelect clinical {...c} name="treatment" defaultValue={now("treatment", photo.plan_item_id ?? "")}>
            <option value="">Tanpa tindakan</option>
            {[...known, ...treatments].map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Waktu foto">{(c) => (
          <FormSelect clinical {...c} name="moment" defaultValue={now("moment", photo.moment ?? "")}>
            <option value="">Belum dipilih</option>
            {MOMENTS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </FormSelect>
        )}</Field>
        {sided(photo.angle) && <Field label="Sisi pasien">{(c) => (
          <FormSelect clinical {...c} name="side" defaultValue={now("side", photo.side ?? "")}>
            <option value="">Belum dipilih</option>
            {(Object.keys(SIDE_LABEL) as PhotoSide[]).map((x) => <option key={x} value={x}>{SIDE_LABEL[x]}</option>)}
          </FormSelect>
        )}</Field>}
        <SubmitButton variant="outline" className="min-h-[var(--target-clinical)] justify-self-start">Simpan Tanda</SubmitButton>
        <FormNotice answer={s} />
      </form>
    </Disclosure>
  );
}

export function DocumentForm({ ctx, path, visit }: { ctx: RenderedContext; path: string; visit: string }) {
  const [s, act] = useActionState<MediaState, FormData>(documentAction, {});
  return (
    <FormSheet label="Unggah Dokumen" answer={s} note="Laporan alat analisis kulit atau surat pasien, sebagai PDF paling besar 5 MB.">{(key, fresh) => (
      <form action={act} key={`d${s.n ?? 0}`} aria-label="Unggah Dokumen" className="grid min-w-0 gap-4">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="path" value={path} /><input type="hidden" name="visit" value={visit} />
        <Field label="Nama dokumen">{(c) => <input {...c} name="name" required minLength={3} maxLength={120} defaultValue={fresh ? s.values?.name : undefined} placeholder="Contoh: Analisis kulit" className={FIELD_INPUT_CLINICAL} />}</Field>
        <Field label="Tanggal dokumen">{(c) => <FormDatePicker {...c} name="taken_on" required defaultValue={fresh ? s.values?.taken_on : undefined} />}</Field>
        <Field label="Berkas PDF">{(c) => <FileInput {...c} name="file" accept="application/pdf" required className="min-h-[var(--target-clinical)]" />}</Field>
        {fresh && s.error && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Dokumen" />
      </form>
    )}</FormSheet>
  );
}
