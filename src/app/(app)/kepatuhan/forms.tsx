"use client";
// Unggah Bukti and the decision on the newest file (UX-58). Tandai Disetujui is the one
// prominent action; Tolak and Cabut ask for a reason first.
import { ContextFields } from "../../../components/context-fields";
import type { RenderedContext } from "../../../modules/org/context/context";
import { Upload } from "lucide-react";
import { useActionState, useState } from "react";
import { FormFoot } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { FileInput } from "../../../components/ui/file-input";
import { Field } from "../../../components/ui/field";
import { SubmitButton } from "../../../components/ui/submit-button";
import { adoptAction, decideAction, type EvidenceState, uploadAction } from "./actions";
import { FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";

const NONE: EvidenceState = {};
const stay = (e: React.FormEvent) => e.preventDefault(); // onReset: what was typed or chosen survives a refusal; a date picker hears the reset anyway, so its value is kept in state
const focusFirst = (el: HTMLFormElement | null) => el?.querySelector<HTMLElement>("input:not([type=hidden])")?.focus();
const focusSelf = (el: HTMLElement | null) => el?.focus();

// `prominent`: the view's one filled button while no file waits for a decision (otherwise Tandai Disetujui is).
// The form closes when the file is stored; its answer then stands beside the button. `told`: the last answer already seen.
export function UploadForm({ obligationKey, ctx, prominent }: { obligationKey: string; ctx: RenderedContext; prominent: boolean }) {
  const [state, action] = useActionState<EvidenceState, FormData>(uploadAction, NONE);
  const [opened, setOpened] = useState<boolean | null>(null); // null: not used yet, so the button takes no focus
  const [told, setTold] = useState(state);
  const [date, setDate] = useState("");
  const news = state === told ? NONE : state;
  const toggle = (to: boolean) => { setOpened(to); setTold(state); setDate(""); };
  if (!opened || news.ok) {
    return (
      <div className="grid min-w-0 gap-3">
        <FormNotice answer={news.ok ? news : NONE} />
        <Button ref={opened === null ? undefined : focusSelf} type="button" variant={prominent ? "default" : "outline"} onClick={() => toggle(true)} className="justify-self-start max-md:w-full"><Upload aria-hidden="true" />Unggah Bukti</Button>
      </div>
    );
  }
  return (
    <form ref={focusFirst} action={action} onReset={stay} aria-label="Unggah bukti" className="grid min-w-0 gap-4">
      <input type="hidden" name="key" value={obligationKey} />
      <ContextFields ctx={ctx} />
      <Field label="Bukti (PDF, PNG atau JPEG, maks. 5 MB)">
        {(c) => <FileInput {...c} name="file" accept="application/pdf,image/png,image/jpeg" required />}
      </Field>
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-start gap-4">
        <Field label="Disusun oleh">
          {(c) => <FormInput {...c} lock="letters" name="expert" required minLength={2} maxLength={120} placeholder="Nama orang yang membuat dokumen" />}
        </Field>
        <Field label="Tanggal dokumen">{(c) => <FormDatePicker {...c} name="date" value={date} onValueChange={setDate} required />}</Field>
      </div>
      <FormNotice answer={news} />
      <FormFoot>
        <Button type="button" variant="outline" onClick={() => toggle(false)}>Batal</Button>
        <SubmitButton pendingLabel="Mengunggah…">Unggah</SubmitButton>
      </FormFoot>
    </form>
  );
}

// The app's proposal signed by a named person of the clinic (0326). The name is typed by hand: the app never fills it in.
export function SignForm({ obligationKey, version, ctx, prominent }: { obligationKey: string; version: number; ctx: RenderedContext; prominent: boolean }) {
  const [state, action] = useActionState<EvidenceState, FormData>(adoptAction, NONE);
  if (state.ok) return <FormNotice answer={state} />;
  return (
    <form action={action} onReset={stay} aria-label="Tanda tangani usulan" className="grid min-w-0 gap-4">
      <input type="hidden" name="key" value={obligationKey} />
      <input type="hidden" name="version" value={version} />
      <ContextFields ctx={ctx} />
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-start gap-4">
        <Field label="Nama lengkap penanggung jawab">{(c) => <FormInput {...c} lock="letters" name="name" required minLength={2} maxLength={120} autoComplete="off" />}</Field>
        <Field label="Jabatan di klinik">{(c) => <FormInput {...c} name="position" required minLength={2} maxLength={120} autoComplete="off" placeholder="Contoh: Kepala Keuangan" />}</Field>
      </div>
      <label className="flex min-h-[var(--target)] cursor-pointer items-start gap-2 py-1 text-sm">
        <input type="checkbox" name="accept" value="ya" required className="mt-0.5 size-4 shrink-0 accent-primary" />
        <span>Saya memeriksa usulan ini dan bertanggung jawab atas penerapannya di klinik ini.</span>
      </label>
      <FormNotice answer={state} />
      <FormFoot><SubmitButton variant={prominent ? "default" : "outline"} pendingLabel="Menyimpan…">Tanda Tangani Usulan</SubmitButton></FormFoot>
    </form>
  );
}

// `proposal`: the newest evidence is the signed proposal, so the words are Aktifkan; `again`: it is in force and asks for its yearly second look.
export function DecideForm({ obligationKey, itemId, fileId, approved, seen, ctx, proposal = false, again = false }: { obligationKey: string; itemId: string; fileId: string; approved: boolean; seen: number; ctx: RenderedContext; proposal?: boolean; again?: boolean }) {
  const [state, action] = useActionState<EvidenceState, FormData>(decideAction, NONE);
  const [valid, setValid] = useState("");
  const [mode, setMode] = useState<null | "none" | "rejected" | "revoked">(null); // null: not used yet; "none": cancelled, so the button takes the focus back
  const [told, setTold] = useState(state);
  const turn = (to: "none" | "rejected" | "revoked") => { setMode(to); setTold(state); };
  const asking = mode === "rejected" || mode === "revoked";
  const back = mode === "none" ? focusSelf : undefined;
  return (
    <form action={action} onReset={stay} aria-label="Keputusan bukti" className="grid min-w-0 gap-3">
      <input type="hidden" name="key" value={obligationKey} />
      <ContextFields ctx={ctx} />
      <input type="hidden" name="item" value={itemId} />
      <input type="hidden" name="file" value={fileId} />
      <input type="hidden" name="seen" value={seen} />
      {asking && (
        <Field label={mode === "rejected" ? "Alasan penolakan" : "Alasan pencabutan"}>
          {(c) => <textarea {...c} ref={focusSelf} name="reason" required minLength={3} maxLength={500} rows={3} placeholder={mode === "rejected" ? "Tulis alasan penolakan" : "Tulis alasan pencabutan"} className={FIELD_TEXTAREA} />}
        </Field>
      )}
      {!asking && !approved && (
        <Field label="Berlaku sampai" optional help={proposal ? "Boleh dikosongkan. Usulan berlaku sampai dicabut dan ditinjau lagi setiap Januari." : "Boleh dikosongkan. Bila kewajiban ini punya masa berlaku standar, tanggal yang kosong atau lebih jauh mengikuti batas standar itu."}>
          {(c) => <FormDatePicker {...c} name="valid" value={valid} onValueChange={setValid} />}
        </Field>
      )}
      <FormNotice answer={state === told ? NONE : state} />
      <div className="flex flex-wrap gap-2">
        {!asking ? (
          approved ? (
            <>
              {again && <SubmitButton name="decision" value="approved">Tetap Berlaku</SubmitButton>}
              <Button ref={back} type="button" variant="destructive" onClick={() => turn("revoked")}>Cabut Persetujuan</Button>
            </>
          ) : (
            <>
              <SubmitButton name="decision" value="approved">{proposal ? "Aktifkan" : "Tandai Disetujui"}</SubmitButton>
              <Button ref={back} type="button" variant="outline" onClick={() => turn("rejected")}>Tolak</Button>
            </>
          )
        ) : (
          <>
            <SubmitButton name="decision" value={mode} variant="destructive">{mode === "rejected" ? "Tolak" : "Cabut"}</SubmitButton>
            <Button type="button" variant="outline" onClick={() => turn("none")}>Batal</Button>
          </>
        )}
      </div>
    </form>
  );
}
