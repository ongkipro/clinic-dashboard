"use client";
// Templat Dokumen and Surat forms (UX-54, PR-74; T-058). Every write form posts its rendered context (HYG-009 B2-1)
// and an idempotency key (a new one after a database answer, the same after an unknown outcome: n); forms stay mounted after success so the result
// shows, except a new template, which opens its own page. One prominent action per form.
import { Check, FileText, Plus } from "lucide-react";
import Link from "next/link";
import { useActionState, useId, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormFoot, FormSection } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { SubmitButton } from "../../../components/ui/submit-button";
import { FormNotice } from "../../../components/ui/form-notice";
import { blanksIn, clearDraftMark, isDraftText } from "../../../lib/draft-text";
import type { RenderedContext } from "../../../modules/org/context/context";
import { CORRECT_TOTP_HINT, ShownVersion, StepUpSign, TotpField, useShownVersion } from "../pemeriksaan/forms";
import { useTrackUnsaved } from "../../../components/ui/unsaved";
import { correctLetterAction, createLetterAction, type DocFormState, retireTemplateAction, saveLetterAction, saveTemplateAction, signLetterAction } from "./actions";
import { FIELDS, type Fields, fieldText, hasField, KIND_LABEL, KIND_PURPOSE, LETTER_TYPE_LABEL, PAPER_LABEL, PLACEHOLDER_HINT } from "./labels";
import { starterOf, untouched } from "./starters";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_HINT, FIELD_INPUT, FIELD_TEXTAREA, SURFACE_CARD } from "../../../components/ui/form-styles";
import { Key } from "../../../components/ui/form-key";

const bodyArea = `${FIELD_TEXTAREA} min-h-[240px]`;

// The fields a template may hold, each a button that puts its code where the cursor stands: nobody types a code by hand.
function FieldButtons({ fields, body, onInsert }: { fields: Fields; body: string; onInsert: (field: string) => void }) {
  const id = useId();
  const more = fields.allowed.filter((k) => !fields.required.includes(k));
  const row = (keys: string[]) => (
    <div className="flex min-w-0 flex-wrap gap-2">
      {keys.map((k) => {
        const there = hasField(body, k);
        return (
          <Button key={k} type="button" variant="outline" size="sm" onClick={() => onInsert(k)}>
            {there ? <Check aria-hidden="true" className="text-success" /> : <Plus aria-hidden="true" className="text-muted-foreground" />}
            <span className="min-w-0 [overflow-wrap:anywhere]">{PLACEHOLDER_HINT[k] ?? k}{there && <span className="sr-only">, sudah ada</span>}</span>
          </Button>
        );
      })}
    </div>
  );
  return (
    <div className="grid min-w-0 content-start gap-3">
      <div role="group" aria-labelledby={`${id}-w`} className="grid min-w-0 gap-1.5">
        <p id={`${id}-w`} className="m-0 text-sm font-medium">
          Wajib ada <span className="font-normal text-muted-foreground">{`(${fields.required.filter((k) => hasField(body, k)).length} dari ${fields.required.length} sudah ada)`}</span>
        </p>
        {row(fields.required)}
      </div>
      {more.length > 0 && <Disclosure summary="Isian lain" count={more.length}><div className="pt-1">{row(more)}</div></Disclosure>}
    </div>
  );
}

// Simpan Versi for an existing template, or the first version of a new one (kinds offered by role), which opens the template's page.
// What is typed lives here, outside the form that remounts after every answer, so a refusal keeps it.
// The example name follows the kind being created (a receipt is not a letter).
const NAME_EXAMPLE: Record<string, string> = {
  receipt: "Contoh: Struk Standar", letter: "Contoh: Surat Keterangan Kunjungan",
};

export function TemplateForm({ ctx, template, kinds, body, paper, kind, fields, used, shown }: {
  ctx: RenderedContext; template: string | null; kinds: string[]; body: string; paper: string; kind: string; fields?: Fields; used: boolean; shown?: string;
}) {
  const [s, act, pending] = useActionState<DocFormState, FormData>(saveTemplateAction, {});
  const [v, setV] = useState({ kind, name: "", letter: "surat_keterangan", paper, body });
  const [said, setSaid] = useState("");
  const set = (part: Partial<typeof v>) => setV((cur) => ({ ...cur, ...part }));
  // Another kind or letter type: a starting text nobody changed follows the choice; the user's own text stays.
  const pick = (part: Partial<typeof v>) => setV((cur) => {
    const to = { ...cur, ...part };
    return cur.body.trim() && untouched(cur.body) ? { ...to, body: starterOf(to.kind, to.letter) ?? "" } : to;
  });
  const starter = starterOf(v.kind, v.letter);
  const draft = v.kind === "letter" && isDraftText(v.body);
  const blanks = v.kind === "letter" ? blanksIn(v.body).length : 0;
  const area = useRef<HTMLTextAreaElement>(null);
  const visited = useRef<HTMLTextAreaElement>(null); // until the text is visited its cursor stands at 0, so a field goes to the end
  const insert = (field: string) => {
    const el = area.current;
    if (!el) return;
    const [from, to] = visited.current === el ? [el.selectionStart, el.selectionEnd] : [el.value.length, el.value.length];
    el.setRangeText(fieldText(el.value.slice(0, from), field), from, to, "end");
    visited.current = el;
    set({ body: el.value });
    setSaid(`${PLACEHOLDER_HINT[field] ?? field} disisipkan.`);
  };
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label={template ? "Simpan versi templat" : "Buat templat"} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key />
      {template && <><input type="hidden" name="template" value={template} /><input type="hidden" name="kind" value={kind} />{shown && <input type="hidden" name="shown" value={shown} />}</>}
      {/* Only a receipt has a choice of paper (template_save refuses the rest). */}
      {v.kind !== "receipt" && <input type="hidden" name="paper" value="a4" />}
      {(!template || v.kind === "receipt") && (
        <FormSection title="Rincian">
          {!template && (
            <Field label="Jenis dokumen" help={KIND_PURPOSE[v.kind]}>{(c) => (
              <FormSelect {...c} name="kind" value={v.kind} onChange={(e) => pick({ kind: e.target.value })}>
                {kinds.map((x) => <option key={x} value={x}>{KIND_LABEL[x]}</option>)}
              </FormSelect>
            )}</Field>
          )}
          {!template && v.kind === "letter" && (
            <Field label="Jenis surat">{(c) => (
              <FormSelect {...c} name="letter_type" value={v.letter} onChange={(e) => pick({ letter: e.target.value })}>
                {Object.entries(LETTER_TYPE_LABEL).map(([x, l]) => <option key={x} value={x}>{l}</option>)}
              </FormSelect>
            )}</Field>
          )}
          {!template && (
            <Field label="Nama templat">{(c) => (
              <input {...c} name="name" required minLength={3} maxLength={120} value={v.name} onChange={(e) => set({ name: e.target.value })}
                placeholder={NAME_EXAMPLE[v.kind]} className={FIELD_INPUT} />
            )}</Field>
          )}
          {v.kind === "receipt" && (
            <Field label="Ukuran kertas" help="Lebar struk mengikuti kertas yang dipilih di printer, 58 atau 80 mm. Pilihan ini mencatat ukuran yang dipakai klinik.">{(c) => (
              <FormSelect {...c} name="paper" value={v.paper} onChange={(e) => set({ paper: e.target.value })}>
                {Object.entries(PAPER_LABEL).map(([x, l]) => <option key={x} value={x}>{l}</option>)}
              </FormSelect>
            )}</Field>
          )}
        </FormSection>
      )}
      <FormSection stacked title={template ? "Ubah templat" : "Teks dokumen"}
        description="Tulis teks yang selalu sama. Untuk data yang berganti, letakkan kursor lalu tekan tombol isian; sistem mengisinya saat dokumen dibuat.">
        {used && <p role="note" className="m-0 rounded-lg border border-warning/25 bg-warning-soft/40 px-3 py-2 text-sm text-foreground">Versi ini sudah dipakai. Perubahan Anda disimpan sebagai versi baru, dan versi lama tetap tersimpan.</p>}
        {starter && !v.body.trim() && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <Button type="button" variant="outline" onClick={() => { set({ body: starter }); setSaid("Teks awal dimasukkan."); area.current?.focus(); }}><FileText aria-hidden="true" /> Pakai Teks Awal</Button>
            <span className={FIELD_HINT}>{v.kind === "receipt" ? "Susunan struk standar, lalu ubah seperlunya." : "Contoh isi surat yang sudah lengkap isiannya, lalu ubah seperlunya."}</span>
          </div>
        )}
        {draft && (
          <div role="note" className="grid min-w-0 justify-items-start gap-2 rounded-lg border border-warning/25 bg-warning-soft/40 px-3 py-2 text-sm text-foreground">
            <p className="m-0">Teks ini masih draf dan belum diperiksa. Baca bersama dokter penanggung jawab, lalu hapus tandanya. Selama masih draf, dokter belum dapat memakainya.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => { set({ body: clearDraftMark(v.body) }); setSaid("Tanda draf dihapus. Simpan untuk memakainya."); area.current?.focus(); }}>Sudah Diperiksa, Hapus Tanda Draf</Button>
          </div>
        )}
        {blanks > 0 && <p className={FIELD_HINT}>{`Bagian [isi: …] (${blanks}) dilengkapi dokter pada setiap surat. Surat tidak dapat ditandatangani sebelum semuanya ditulis.`}</p>}
        <div className="@container min-w-0">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @min-[52rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Field label="Isi templat" help="Jangan menulis data pasien.">{(c) => (
              <textarea ref={area} {...c} name="body" required minLength={10} maxLength={20000} value={v.body}
                onFocus={(e) => { visited.current = e.currentTarget; }} onChange={(e) => set({ body: e.target.value })}
                placeholder="Tulis isi dokumen di sini" className={`${bodyArea} ${v.kind === "receipt" ? "font-mono" : ""}`} />
            )}</Field>
            <FieldButtons fields={fields ?? FIELDS[v.kind]} body={v.body} onInsert={insert} />
          </div>
        </div>
        <p role="status" className="sr-only">{said}</p>
      </FormSection>
      {/* A new template is saved as itself ("Simpan Templat"), later edits as a version. */}
      <FormNotice answer={s} />
      <FormFoot>
        <Button asChild variant="ghost"><Link href={`/templat/dokumen?jenis=${v.kind}`}>Batal</Link></Button>
        <SubmitButton aria-disabled={pending}>{draft ? "Simpan Draf" : template ? "Simpan Versi" : "Simpan Templat"}</SubmitButton>
      </FormFoot>
    </form>
  );
}

export function RetireForm({ ctx, template, active }: { ctx: RenderedContext; template: string; active: boolean }) {
  const [s, act] = useActionState<DocFormState, FormData>(retireTemplateAction, {});
  if (!active) return s.ok ? <FormNotice answer={s} /> : null;
  return (
    <div className={SURFACE_CARD}>
      <Disclosure summary="Pensiunkan Templat" tone="danger">
        <form action={act} key={`r${s.n ?? 0}`} aria-label="Pensiunkan templat" className="grid min-w-0 justify-items-start gap-2 pt-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="template" value={template} />
          <p className={FIELD_HINT}>Templat ini tidak dapat dipakai lagi untuk dokumen baru dan tidak dapat diaktifkan kembali. Dokumen dan versi yang sudah ada tetap tersimpan.</p>
          <FormNotice answer={s} />
          <SubmitButton variant="destructive" pendingLabel="Memproses…">Pensiunkan</SubmitButton>
        </form>
      </Disclosure>
    </div>
  );
}

export type LetterVisit = { visit_id: string; label: string; disabled: boolean };
export function NewLetterForm({ ctx, visits, templates, preset, hasEarlier }: {
  ctx: RenderedContext; visits: LetterVisit[]; templates: { version_id: string; label: string }[]; preset: string | null; hasEarlier?: boolean;
}) {
  const [s, act] = useActionState<DocFormState, FormData>(createLetterAction, {});
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Buat surat" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key />
      <FormSection title="Surat baru" description="Isi surat disusun dari templat dan masih dapat Anda ubah sebelum ditandatangani.">
        <Field label="Pasien" help={hasEarlier ? "Surat untuk kunjungan hari lain memakai tanggal hari ini dan menyebut tanggal kunjungannya." : undefined}>{(c) => (
          <FormCombobox {...c} name="visit" required defaultValue={s.values?.visit ?? preset ?? ""} searchPlaceholder="Cari pasien…">
            <option value="" disabled>Pilih pasien dan kunjungannya</option>
            {visits.map((v) => <option key={v.visit_id} value={v.visit_id} disabled={v.disabled}>{v.label}</option>)}
          </FormCombobox>
        )}</Field>
        <Field label="Templat">{(c) => (
          <FormCombobox {...c} name="template_version" required defaultValue={s.values?.template_version ?? ""} searchPlaceholder="Cari templat…">
            <option value="" disabled>Pilih templat surat</option>
            {templates.map((t) => <option key={t.version_id} value={t.version_id}>{t.label}</option>)}
          </FormCombobox>
        )}</Field>
      </FormSection>
      <FormNotice answer={s} />
      <FormFoot>
        <Button asChild variant="ghost"><Link href="/templat/surat">Batal</Link></Button>
        <SubmitButton pendingLabel="Membuat…">Buat Surat</SubmitButton>
      </FormFoot>
    </form>
  );
}

// The draft editor (author only); the signed letter shows the correction form instead. The draft's id (letterFormId) lets Tanda
// Tangani wait for its unsaved edits and offer Simpan Draf (HYG-AUDIT-86).
const letterFormId = (letter: string, mode: "draft" | "correct") => `surat-${letter}${mode === "correct" ? "-koreksi" : ""}`;
export function LetterBodyForm({ ctx, letter, body, version, mode }: { ctx: RenderedContext; letter: string; body: string; version: string; mode: "draft" | "correct" }) {
  const [s, act] = useActionState<DocFormState, FormData>(mode === "draft" ? saveLetterAction : correctLetterAction, {});
  const id = useId();
  const ref = useRef<HTMLFormElement>(null);
  useTrackUnsaved(letterFormId(letter, mode), ref, s);
  const shown = useShownVersion(s, version);
  return (
    <form ref={ref} id={letterFormId(letter, mode)} action={act} key={`b${s.n ?? 0}`} aria-label={mode === "draft" ? "Ubah draf surat" : "Koreksi surat"} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="letter" value={letter} />
      {mode === "draft" ? <ShownVersion editor={letterFormId(letter, mode)} version={shown} /> : <input type="hidden" name="seen" value={shown} />}
      <Field label={mode === "draft" ? "Isi surat" : "Isi surat yang dikoreksi"}>{(c) => (
        <textarea {...c} name="body" required minLength={10} maxLength={40000} defaultValue={s.values?.body ?? body} placeholder="Tulis isi surat" className={bodyArea} />
      )}</Field>
      {mode === "correct" && (
        <Field label="Alasan koreksi">{(c) => (
          <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={s.values?.reason} placeholder="Tulis alasan koreksi surat" className={FIELD_INPUT} />
        )}</Field>
      )}
      {mode === "correct" && <TotpField id={id} hint={CORRECT_TOTP_HINT} />}
      <FormNotice answer={s} />
      <SubmitButton variant={mode === "draft" ? "outline" : "default"} className="justify-self-start max-md:w-full">{mode === "draft" ? "Simpan Draf" : "Simpan Koreksi"}</SubmitButton>
    </form>
  );
}

// Tanda Tangani of a draft letter (D-04): the shared step-up form; the draft's saved body is what is signed, so it waits for unsaved
// edits of the draft (HYG-AUDIT-86) and posts the version of the text the draft editor shows (`shown`, HYG-AUDIT-90).
export function SignLetter({ ctx, letter }: { ctx: RenderedContext; letter: string }) {
  return (
    <StepUpSign action={signLetterAction} label="Tanda tangani surat" editor={{ form: letterFormId(letter, "draft"), save: "Simpan Draf" }}
      hint="Yang ditandatangani adalah isi draf yang tersimpan. Kode dari aplikasi autentikator; boleh kosong bila Anda memverifikasi dalam 5 menit terakhir.">
      <ContextFields ctx={ctx} /><input type="hidden" name="letter" value={letter} />
    </StepUpSign>
  );
}
