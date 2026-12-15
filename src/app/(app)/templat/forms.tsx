"use client";
// Templat Dokumen and Surat forms (UX-54, PR-74; T-058). Every write form posts its rendered context (HYG-009 B2-1)
// and a fresh idempotency key (remounted after every answer: n); forms stay mounted after success so the result
// shows. One prominent action per form.
import Link from "next/link";
import { useActionState, useId, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { CORRECT_TOTP_HINT, StepUpSign, TotpField } from "../pemeriksaan/forms";
import { useTrackUnsaved } from "../../../components/ui/unsaved";
import { correctLetterAction, createLetterAction, type DocFormState, retireTemplateAction, saveLetterAction, saveTemplateAction, signLetterAction } from "./actions";
import { KIND_LABEL, LETTER_TYPE_LABEL, PAPER_LABEL, PLACEHOLDER_HINT } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";

const input = FIELD_INPUT;
const area = `${FIELD_TEXTAREA} min-h-[240px] font-mono text-sm`;
const hint = "m-0 text-xs text-muted-foreground";

function Notice({ s }: { s: DocFormState }) {
  return (
    <>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{s.ok}</p>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
function Placeholders({ required, allowed }: { required: string[]; allowed: string[] }) {
  return (
    <details className="min-w-0">
      <summary className="flex min-h-[44px] cursor-pointer items-center text-[var(--tint)]">Daftar isian</summary>
      <ul className="m-0 grid min-w-0 list-none gap-1 p-0 pt-2">
        {allowed.map((k) => (
          <li key={k} className="min-w-0 [overflow-wrap:anywhere]">
            <code>{`{{${k}}}`}</code> — {PLACEHOLDER_HINT[k] ?? k}{required.includes(k) ? " (wajib)" : ""}
          </li>
        ))}
      </ul>
    </details>
  );
}

// Simpan Versi for an existing template, or the first version of a new one (kinds offered by role).
// The example name follows the kind being created (a receipt is not a letter).
const NAME_EXAMPLE: Record<string, string> = {
  receipt: "Contoh: Struk Standar", consent: "Contoh: Persetujuan Tindakan Laser", letter: "Contoh: Surat Keterangan Kunjungan", legal: "Contoh: Kebijakan Privasi",
};

export function TemplateForm({ ctx, template, kinds, body, paper, kind, required, allowed, used }: {
  ctx: RenderedContext; template: string | null; kinds: string[]; body: string; paper: string; kind: string | null;
  required: string[]; allowed: string[]; used: boolean;
}) {
  const [s, act, pending] = useActionState<DocFormState, FormData>(saveTemplateAction, {});
  const [k, setK] = useState(kind ?? kinds[0]);
  const id = useId();
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label={template ? "Simpan versi templat" : "Buat templat"} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key />
      {template && <input type="hidden" name="template" value={template} />}
      {used && <p role="note" className="m-0 rounded-[var(--radius-field)] bg-[var(--warning-soft)] px-3 py-2 text-[var(--warning)]">Versi sudah dipakai — buat versi baru. Versi lama tetap tersimpan.</p>}
      {!template && (
        <>
          <div className="grid min-w-0 content-start gap-1">
            <label htmlFor={`${id}-k`} className="font-semibold">Jenis</label>
            <FormSelect id={`${id}-k`} name="kind" value={k} onChange={(e) => setK(e.target.value)}>
              {kinds.map((x) => <option key={x} value={x}>{KIND_LABEL[x]}</option>)}
            </FormSelect>
          </div>
          {k === "letter" && (
            <div className="grid min-w-0 content-start gap-1">
              <label htmlFor={`${id}-l`} className="font-semibold">Jenis surat</label>
              <FormSelect id={`${id}-l`} name="letter_type" defaultValue="surat_keterangan">
                {Object.entries(LETTER_TYPE_LABEL).map(([x, l]) => <option key={x} value={x}>{l}</option>)}
              </FormSelect>
            </div>
          )}
          <div className="grid min-w-0 content-start gap-1">
            <label htmlFor={`${id}-n`} className="font-semibold">Nama templat</label>
            <input id={`${id}-n`} name="name" required minLength={3} maxLength={120} placeholder={NAME_EXAMPLE[k] ?? "Contoh: Surat Keterangan Kunjungan"} className={input} />
          </div>
        </>
      )}
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-p`} className="font-semibold">Ukuran kertas</label>
        <FormSelect id={`${id}-p`} name="paper" defaultValue={paper}>
          {Object.entries(PAPER_LABEL).filter(([x]) => k === "receipt" || x === "a4").map(([x, l]) => <option key={x} value={x}>{l}</option>)}
        </FormSelect>
      </div>
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-b`} className="font-semibold">Isi templat</label>
        <textarea id={`${id}-b`} name="body" required minLength={10} maxLength={20000} defaultValue={body} placeholder="Tulis isi templat menggunakan isian seperti {{pasien.nama}}" className={area} />
        <p className={hint}>Gunakan isian seperti {"{{pasien.nama}}"}; jangan menulis data pasien langsung.</p>
      </div>
      {required.length > 0 && <Placeholders required={required} allowed={allowed} />}
      <Notice s={s} />
      {!template && s.id && <Link href={`/templat/dokumen/${s.id}`} className="inline-flex min-h-[44px] items-center font-semibold text-[var(--tint)]">Buka templat</Link>}
      {/* Content width on desktop, full width on phones; a new template is saved as itself ("Simpan Templat"), later edits as a version. */}
      <Button type="submit" size="lg" aria-disabled={pending} className="justify-self-start max-md:w-full">{pending ? "Menyimpan…" : template ? "Simpan Versi" : "Simpan Templat"}</Button>
    </form>
  );
}

export function RetireForm({ ctx, template, active }: { ctx: RenderedContext; template: string; active: boolean }) {
  const [s, act, pending] = useActionState<DocFormState, FormData>(retireTemplateAction, {});
  if (!active) return <Notice s={{ ok: s.ok }} />;
  return (
    <details className="min-w-0">
      <summary className="flex min-h-[44px] cursor-pointer items-center text-[var(--danger)]">Pensiunkan Templat</summary>
      <form action={act} key={`r${s.n ?? 0}`} aria-label="Pensiunkan templat" className="grid min-w-0 gap-2 pt-2">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="template" value={template} />
        <p className={hint}>Templat tidak dapat dipakai untuk surat baru. Surat dan versi yang sudah ada tetap tersimpan.</p>
        <Notice s={s} />
        <Button type="submit" variant="destructive" aria-disabled={pending}>Pensiunkan</Button>
      </form>
    </details>
  );
}

export type LetterVisit = { visit_id: string; label: string; disabled: boolean };
export function NewLetterForm({ ctx, visits, templates, preset }: {
  ctx: RenderedContext; visits: LetterVisit[]; templates: { version_id: string; label: string }[]; preset: string | null;
}) {
  const [s, act, pending] = useActionState<DocFormState, FormData>(createLetterAction, {});
  const id = useId();
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Buat surat" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key />
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-v`} className="font-semibold">Pasien</label>
        <FormCombobox id={`${id}-v`} name="visit" required defaultValue={preset ?? ""} searchPlaceholder="Cari pasien…">
          <option value="" disabled>Pilih pasien kunjungan hari ini</option>
          {visits.map((v) => <option key={v.visit_id} value={v.visit_id} disabled={v.disabled}>{v.label}</option>)}
        </FormCombobox>
      </div>
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-t`} className="font-semibold">Templat</label>
        <FormCombobox id={`${id}-t`} name="template_version" required defaultValue="" searchPlaceholder="Cari templat…">
          <option value="" disabled>Pilih templat surat</option>
          {templates.map((t) => <option key={t.version_id} value={t.version_id}>{t.label}</option>)}
        </FormCombobox>
      </div>
      <Notice s={s} />
      {s.id && <Link href={`/templat/surat/${s.id}`} className="inline-flex min-h-[44px] items-center font-semibold text-[var(--tint)]">Buka draf surat</Link>}
      <Button type="submit" size="lg" aria-disabled={pending || visits.length === 0 || templates.length === 0} className="justify-self-start max-md:w-full">{pending ? "Membuat…" : "Buat Surat"}</Button>
    </form>
  );
}

// The draft editor (author only); the signed letter shows the correction form instead. The draft's id (letterFormId) lets Tanda
// Tangani wait for its unsaved edits and offer Simpan Draf (HYG-AUDIT-86).
const letterFormId = (letter: string, mode: "draft" | "correct") => `surat-${letter}${mode === "correct" ? "-koreksi" : ""}`;
export function LetterBodyForm({ ctx, letter, body, mode }: { ctx: RenderedContext; letter: string; body: string; mode: "draft" | "correct" }) {
  const [s, act, pending] = useActionState<DocFormState, FormData>(mode === "draft" ? saveLetterAction : correctLetterAction, {});
  const id = useId();
  const ref = useRef<HTMLFormElement>(null);
  useTrackUnsaved(letterFormId(letter, mode), ref, s);
  return (
    <form ref={ref} id={letterFormId(letter, mode)} action={act} key={`b${s.n ?? 0}`} aria-label={mode === "draft" ? "Ubah draf surat" : "Koreksi surat"} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="letter" value={letter} />
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-b`} className="font-semibold">{mode === "draft" ? "Isi surat" : "Isi surat yang dikoreksi"}</label>
        <textarea id={`${id}-b`} name="body" required minLength={10} maxLength={40000} defaultValue={s.values?.body ?? body} placeholder="Tulis isi surat" className={area} />
      </div>
      {mode === "correct" && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-r`} className="font-semibold">Alasan koreksi</label>
          <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} defaultValue={s.values?.reason} placeholder="Tulis alasan koreksi surat" className={input} />
        </div>
      )}
      {mode === "correct" && <TotpField id={id} hint={CORRECT_TOTP_HINT} />}
      <Notice s={s} />
      <Button type="submit" variant={mode === "draft" ? "secondary" : "default"} aria-disabled={pending}>{pending ? "Menyimpan…" : mode === "draft" ? "Simpan Draf" : "Simpan Koreksi"}</Button>
    </form>
  );
}

// Tanda Tangani of a draft letter (D-04): the shared step-up form; the draft's saved body is what is signed, so it waits for unsaved
// edits of the draft (HYG-AUDIT-86).
export function SignLetter({ ctx, letter }: { ctx: RenderedContext; letter: string }) {
  return (
    <StepUpSign action={signLetterAction} label="Tanda tangani surat" editor={{ form: letterFormId(letter, "draft"), save: "Simpan Draf" }}
      hint="Yang ditandatangani adalah isi draf yang tersimpan. Kode dari aplikasi autentikator; boleh kosong bila Anda memverifikasi dalam 5 menit terakhir.">
      <ContextFields ctx={ctx} /><input type="hidden" name="letter" value={letter} />
    </StepUpSign>
  );
}
