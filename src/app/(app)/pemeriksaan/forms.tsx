"use client";
// Pemeriksaan forms (UX-8, PR-10; T-052). Every write form posts its rendered context (HYG-009 B2-1) and fresh
// idempotency keys (remounted after every answer: n). The face map: an in-house SVG per template (no third-party
// art); a tap places the point in integer permille of the drawing; the same form has numeric X/Y fields as the
// keyboard path, and the points are listed in a table.
import Link from "next/link";
import { Stethoscope } from "lucide-react";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { Mark, Plan, SheetFact } from "../../../modules/clinical/exam/exam";
import type { RenderedContext } from "../../../modules/org/context/context";
import { ConfirmSubmit } from "../kasir/confirm";
import {
  addendumAction, closePlanAction, correctAction, type ExamState, itemAction, markAction, openAction, planAction, removeItemAction, removeMarkAction, type RxState, saveAction,
  sendToKasirAction, signAction, verifyAction,
} from "./actions";
import type { CatalogOption } from "./data";
import {
  formatDose, formatVital, ICD10, ICD10_LIST_PATTERN, ICD10_MAX, isNegated, LAYER_LABEL, MAP_LABEL, rupiah, SECTION_LABEL, TEMPLATE_FIELDS, TEMPLATE_LABEL, UNIT_LABEL, VITALS,
} from "./labels";
import { isNotKnown } from "./safety";
import { PART } from "./section";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { useTrackUnsaved, useUnsaved, useUnsavedRefusal } from "../../../components/ui/unsaved";
import { formatQtyId } from "../../../modules/import/sheet";
import { FormNotice } from "../../../components/ui/form-notice";

const input = FIELD_INPUT;
const hintCls = "m-0 text-xs text-muted-foreground";
type Ids = { ctx: RenderedContext; visit: string; exam: string };

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
function Hidden({ ctx, visit, exam }: Ids) {
  return (<><ContextFields ctx={ctx} /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="exam" value={exam} /></>);
}

export function OpenExam({ ctx, visit, label }: { ctx: RenderedContext; visit: string; label: string }) {
  const [s, act] = useActionState<ExamState, FormData>(openAction, {});
  return (
    <form action={act} key={`o${s.n ?? 0}`} aria-label={`Mulai pemeriksaan ${label}`} className="grid gap-1">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
      <SubmitButton className="max-md:w-full" pendingLabel="Membuka…"><Stethoscope aria-hidden="true" />Mulai Pemeriksaan</SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}

// ── Intake verification (CLIN-004): Benar / Koreksi per fact ────────────────────────────────────────
export function VerifyFact({ ids, fact, label }: { ids: Ids; fact: SheetFact; label: string }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(verifyAction, {});
  // Koreksi keeps the version its field was opened with: another action on the page may refresh the props under the text being typed.
  const [fixing, setFixing] = useState<{ shown: string } | null>(null);
  const [seen, setSeen] = useState(s.n ?? 0);
  if ((s.n ?? 0) !== seen) {
    setSeen(s.n ?? 0);
    if (s.ok) setFixing(null);
  }
  const id = useId();
  const now = fact.verification?.corrected_value ?? fact.value;
  // The structured answer (intake.ts NO_ALLERGY) over another value: "Benar" puts that value back (0190), so the button says so.
  const cleared = fact.kind === "allergy" && now === "Tidak ada alergi" && fact.value !== now;
  return (
    <form action={act} key={`v${s.n ?? 0}`} aria-label={`Verifikasi ${label}`} className="grid min-w-0 gap-2">
      <Hidden {...ids} /><Key /><input type="hidden" name="fact" value={fact.id} />
      {/* The decision is on the value shown here: one made since by another doctor is refused (rule 108, 0206). */}
      <input type="hidden" name="shown" value={fixing ? fixing.shown : fact.shown} />
      {!fixing ? (
        <div className="flex min-w-0 flex-wrap gap-2">
          {cleared && <input type="hidden" name="undo" value="1" />}
          {(cleared || !fact.verification) && <Button type="submit" name="decision" value="confirmed" variant="outline" aria-disabled={pending}>{cleared ? "Kembalikan Alergi" : "Benar"}</Button>}
          <Button type="button" variant="ghost" onClick={() => setFixing({ shown: fact.shown })}>Koreksi</Button>
          {/* An allergy that warns is cleared in the red box, with its reason (_alergi/forms.tsx, rule 109); an answer that names none here. */}
          {fact.kind === "allergy" && !cleared && now !== "Tidak ada alergi" && (isNegated(now) || isNotKnown(now)) &&
            <Button type="submit" name="clear" value="1" variant="ghost" aria-disabled={pending}>Tidak ada alergi</Button>}
        </div>
      ) : (
        <div className="grid min-w-0 gap-2">
          <label htmlFor={`${id}-v`} className={FIELD_LABEL}>Koreksi {label.toLowerCase()}</label>
          <input id={`${id}-v`} name="value" maxLength={500} defaultValue={s.values?.value || now} placeholder={`Tulis koreksi ${label.toLowerCase()}`} className={input} />
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="submit" name="decision" value="corrected" variant="outline" aria-disabled={pending}>Simpan Koreksi</Button>
            <Button type="button" variant="ghost" onClick={() => setFixing(null)}>Batal</Button>
          </div>
        </div>
      )}
      <FormNotice answer={s} />
    </form>
  );
}

// Allergies of an earlier visit that this draft cleared (0190): each can be put back until the examination is signed. Always mounted while
// the sheet is editable, so the answer still shows after the last row has left.
export function ClearedAllergies({ ids, items }: { ids: Ids; items: { fact_id: string; value: string; shown: string }[] }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(verifyAction, {});
  const h = useId();
  // The answer belongs to the list it left behind: once the list grows again (another allergy cleared) it no longer holds. A list that
  // still shrinks is the undo itself arriving after its answer.
  const [at, setAt] = useState({ n: s.n ?? 0, left: items.length });
  if (at.n !== (s.n ?? 0) || items.length < at.left) setAt({ n: s.n ?? 0, left: items.length });
  const answer = s.ok && items.length > at.left ? {} : s;
  if (items.length === 0 && !answer.ok && !answer.error) return null;
  return (
    <div className="grid min-w-0 basis-full gap-2">
      {items.length > 0 && (
        <>
          <p id={h} className="m-0 text-sm font-semibold">Alergi yang dihapus di pemeriksaan ini</p>
          <ul aria-labelledby={h} className="m-0 grid min-w-0 list-none gap-2 p-0">
            {items.map((x) => (
              <li key={x.fact_id}>
                <form action={act} key={`b${s.n ?? 0}`} aria-label={`Kembalikan alergi ${x.value}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <Hidden {...ids} /><Key /><input type="hidden" name="fact" value={x.fact_id} /><input type="hidden" name="shown" value={x.shown} />
                  <input type="hidden" name="decision" value="confirmed" /><input type="hidden" name="undo" value="1" />
                  <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{x.value}</span>
                  <Button type="submit" variant="outline" aria-disabled={pending} aria-label={`Kembalikan alergi ${x.value}`}>Kembalikan</Button>
                </form>
              </li>
            ))}
          </ul>
        </>
      )}
      <FormNotice answer={answer} />
    </div>
  );
}

// ── SOAP with a template picker, vitals and ICD-10 ────────────────────────────────────────────────
type Exam = { updated_at: string; version?: number | null; subjective: string | null; objective: string | null; assessment: string | null; plan_note: string | null; template_key: string | null;
  template_values: Record<string, string>; vitals: Record<string, number>; icd10_codes: string[] };
// `correct`: the same fields over the signed record's current version, with a reason (D-03, PR-13).
// The draft form's id (soapFormId) lets Tanda Tangani wait for its unsaved edits and offer its Simpan (HYG-AUDIT-86).
export const soapFormId = (exam: string) => `soap-${exam}`;
// HYG-AUDIT-90: the stored version of the text an editor shows. Another action on the page refreshes the props, but the editor keeps
// showing the text it was loaded with, so the version moves only with the editor's own successful save. The editor renders it into the
// sign form (`form=`), beside the text it stands for.
export const safetyFormId = (exam: string) => `keselamatan-${exam}`;
const signFormId = (editor: string) => `${editor}-ttd`;
export function useShownVersion(answer: { ok?: string; n?: number }, stored: string): string {
  const [shown, setShown] = useState(stored);
  const [seen, setSeen] = useState(answer.n ?? 0);
  if ((answer.n ?? 0) !== seen) {
    setSeen(answer.n ?? 0);
    if (answer.ok) setShown(stored);
  }
  return shown;
}
export const ShownVersion = ({ editor, version }: { editor: string; version: string }) => <input type="hidden" form={signFormId(editor)} name="shown" value={version} />;
export function SoapForm({ ids, exam, correct = false }: { ids: Ids; exam: Exam; correct?: boolean }) {
  const [s, act] = useActionState<ExamState, FormData>(correct ? correctAction : saveAction, {});
  const [tpl, setTpl] = useState(exam.template_key ?? "");
  const id = useId();
  const formId = correct ? `${soapFormId(ids.exam)}-koreksi` : soapFormId(ids.exam);
  const ref = useRef<HTMLFormElement>(null);
  useTrackUnsaved(formId, ref, s);
  const shown = useShownVersion(s, correct ? String(exam.version ?? "") : exam.updated_at);
  // After a refusal the fields default to what was typed (actions.ts keepSoap), so React's reset keeps them; otherwise the stored exam.
  const typed = s.values;
  // A field the refused post did not carry (another template's fields) keeps its stored value.
  const val = (k: string, stored: string) => (typed && k in typed ? typed[k] : stored);
  return (
    <form ref={ref} id={formId} action={act} aria-label={correct ? "Koreksi rekam medis" : "Pemeriksaan SOAP"} className="@container grid min-w-0 gap-4">
      <Hidden {...ids} /><Key key={`k${s.n ?? 0}`} />
      {correct ? <input type="hidden" name="seen" value={shown} /> : <ShownVersion editor={formId} version={shown} />}
      <div className="grid min-w-0 content-start gap-1.5">
        <label htmlFor={`${id}-t`} className={FIELD_LABEL}>Templat pemeriksaan</label>
        <FormSelect id={`${id}-t`} name="template_key" value={tpl} onChange={(e) => setTpl(e.target.value)}>
          <option value="">Tanpa templat</option>
          {Object.entries(TEMPLATE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </FormSelect>
      </div>
      {tpl && (
        <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
          <legend className="mb-1 text-sm font-semibold text-foreground">Penilaian {TEMPLATE_LABEL[tpl]}</legend>
          {TEMPLATE_FIELDS[tpl].map((f) => (
            <div key={f.key} className="grid min-w-0 content-start gap-1">
              <label htmlFor={`${id}-${f.key}`} className={FIELD_LABEL}>{f.label}</label>
              {f.options ? (
                <FormSelect id={`${id}-${f.key}`} name={`tv_${f.key}`} defaultValue={val(`tv_${f.key}`, exam.template_key === tpl ? exam.template_values[f.key] ?? "" : "")}>
                  <option value="">Belum diisi</option>
                  {f.options.map((o) => <option key={o} value={o}>{o.replace("_", " ")}</option>)}
                </FormSelect>
              ) : (
                <FormInput id={`${id}-${f.key}`} lock="digits" maxLength={3} name={`tv_${f.key}`} pattern="\d{1,3}" defaultValue={val(`tv_${f.key}`, exam.template_key === tpl ? exam.template_values[f.key] ?? "" : "")} placeholder="0" />
              )}
            </div>
          ))}
        </fieldset>
      )}
      <div className="grid min-w-0 gap-4 @min-[44rem]:grid-cols-2">
      {(Object.keys(SECTION_LABEL) as (keyof typeof SECTION_LABEL)[]).map((k) => (
        <div key={k} className="grid min-w-0 content-start gap-1.5">
          <label htmlFor={`${id}-${k}`} className={FIELD_LABEL}>{SECTION_LABEL[k]}</label>
          <textarea id={`${id}-${k}`} name={k} rows={3} maxLength={4000} defaultValue={val(k, exam[k] ?? "")} placeholder={`Tulis ${SECTION_LABEL[k].toLowerCase()}`} className={FIELD_TEXTAREA} />
        </div>
      ))}
      </div>
      <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2 @min-[44rem]:grid-cols-3">
        <legend className="mb-1 text-sm font-semibold text-foreground">Tanda vital</legend>
        {VITALS.map((v) => (
          <div key={v.key} className="grid min-w-0 content-start gap-1">
            <label htmlFor={`${id}-${v.key}`} className={FIELD_LABEL}>{v.label} <span className={hintCls}>({v.unit})</span></label>
            {/* Temperature is typed in °C with one decimal ("36,5"); stored as tenths (suhu_c10). */}
            {v.key === "suhu_c10"
              ? <FormInput id={`${id}-${v.key}`} lock="decimal" maxLength={4} name={`vital_${v.key}`} inputMode="decimal" defaultValue={val(`vital_${v.key}`, exam.vitals[v.key] != null ? formatVital(v.key, exam.vitals[v.key]) : "")} placeholder="Contoh: 36,5" />
              : <FormInput id={`${id}-${v.key}`} lock="digits" maxLength={4} name={`vital_${v.key}`} pattern="\d{1,4}" defaultValue={val(`vital_${v.key}`, exam.vitals[v.key] != null ? String(exam.vitals[v.key]) : "")} placeholder={`Isi ${v.label.toLowerCase()}`} />}
          </div>
        ))}
      </fieldset>
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="mb-1 text-sm font-semibold text-foreground">Diagnosis (ICD-10)</legend>
        <p className={hintCls}>Pilih dari daftar singkat, atau ketik kode lain di bawah. Paling banyak {ICD10_MAX} kode.</p>
        <div className="flex min-w-0 flex-wrap gap-2">
          {ICD10.map(([c, name]) => (
            <label key={c} className="inline-flex min-h-[var(--target)] max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-sm shadow-xs transition-colors hover:bg-accent has-[:checked]:border-primary has-[:checked]:bg-tint-select has-[:checked]:text-tint-ink">
              <input type="checkbox" name="icd" value={c} defaultChecked={typed ? (typed.icd ?? "").split(",").includes(c) : exam.icd10_codes.includes(c)} className="size-4 shrink-0 accent-primary" />
              <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-semibold">{c}</span> {name}</span>
            </label>
          ))}
        </div>
        <div className="grid min-w-0 content-start gap-1.5">
          <label htmlFor={`${id}-icd-lain`} className={FIELD_LABEL}>Kode ICD-10 lain</label>
          {/* The browser blocks a malformed list before submit: a server refusal would reset the form and lose unsaved SOAP text
              (React form actions reset uncontrolled fields; REVIEW-W7-final M1). The server keeps the same check (parseIcd10List). */}
          {/* The saved diagnosis order is its SATUSEHAT Condition rank: kept for codes that stay, new codes follow (DEC-156). */}
          <input type="hidden" name="icd_saved" value={exam.icd10_codes.join(",")} />
          <input id={`${id}-icd-lain`} name="icd_lain" maxLength={120} autoCapitalize="characters" spellCheck={false} aria-describedby={`${id}-icd-lain-hint`}
            pattern={ICD10_LIST_PATTERN} title="Kode ICD-10 dipisah koma, contoh: L65.9, Z41.1"
            defaultValue={val("icd_lain", exam.icd10_codes.filter((c) => !ICD10.some(([k]) => k === c)).join(", "))} placeholder="Contoh: L65.9, L60.0" className={input} />
          <p id={`${id}-icd-lain-hint`} className={hintCls}>Pisahkan dengan koma. Nama diagnosis untuk kode di luar daftar singkat tidak ditampilkan.</p>
        </div>
      </fieldset>
      {correct && (
        <div className="grid min-w-0 content-start gap-1.5">
          <label htmlFor={`${id}-reason`} className={FIELD_LABEL}>Alasan koreksi</label>
          <textarea id={`${id}-reason`} name="reason" rows={2} required minLength={3} maxLength={500} defaultValue={typed?.reason} placeholder="Tulis alasan koreksi" className={FIELD_TEXTAREA} />
        </div>
      )}
      {correct && <TotpField id={id} hint={CORRECT_TOTP_HINT} />}
      <FormNotice answer={s} />
      <SubmitButton className="justify-self-end max-md:w-full">{correct ? "Simpan Koreksi" : "Simpan Pemeriksaan"}</SubmitButton>
    </form>
  );
}

// ── Tanda Tangani with the TOTP step-up (D-01, D-04; DEC-138) ────────────────────────────────────────
// One prominent action. The 6-digit code may stay empty when this session passed the step-up in the last 5 minutes;
// the server asks for it otherwise. Shared by the examination and the letter (their own action and hidden fields).
type SignState = { error?: string; ok?: string; n?: number };
// The 6-digit code field of a step-up (signing, and corrections of a signed record or letter: DEC-145 (3)).
export function TotpField({ id, hint }: { id: string; hint: string }) {
  return (
    <div className="grid min-w-0 content-start gap-2">
      <label htmlFor={`${id}-otp`} className={FIELD_LABEL}>Kode autentikator</label>
      <FormInput id={`${id}-otp`} name="totp_code" lock="digits" maxLength={6} pattern="[0-9]{6}" autoComplete="one-time-code"
        placeholder="6 digit" aria-describedby={`${id}-h`} className="max-w-[12rem] tabular-nums tracking-[0.2em]" />
      <p id={`${id}-h`} className={hintCls}>{hint}</p>
    </div>
  );
}
// In place of the code field for an account that has no authenticator yet. `later`: the note itself is saved now.
export function NoAuthenticator({ later = false }: { later?: boolean }) {
  return (
    <p className="m-0 text-sm [overflow-wrap:anywhere]">
      {later ? "Catatan disimpan sekarang dan ditandatangani nanti. " : ""}Tanda tangan memakai kode aplikasi autentikator, dan akun Anda belum punya.{" "}
      <Link href="/saya/keamanan" prefetch={false} className="font-medium underline underline-offset-2">Pasang Autentikator</Link>
    </p>
  );
}
export const CORRECT_TOTP_HINT = "Koreksi memakai kode autentikator seperti tanda tangan; boleh kosong bila Anda memverifikasi dalam 5 menit terakhir.";
// `editor`: the form whose stored text is signed (HYG-AUDIT-86). While it shows unsaved edits the sign waits (aria-disabled, the
// submit cancelled) and names why, with that form's own Simpan button beside it (`form=` submits the editor, not this form).
// `ask`: asked once before signing (ConfirmSubmit), e.g. a visit without plan items, since signing locks the plan.
// `also`: a second form on the page whose answers belong under the same signature (Pertanyaan keselamatan); it is waited for in the same way.
export function StepUpSign({ action, label, hint, children, editor, also, ask }: {
  action: (p: SignState, f: FormData) => Promise<SignState>; label: string; hint: string; children: React.ReactNode;
  editor?: { form: string; save: string }; also?: { form: string; save: string; text: string }; ask?: string;
}) {
  const [s, act, pending] = useActionState<SignState, FormData>(action, {});
  const id = useId();
  const typing = useUnsaved(editor?.form ?? "") && !!editor;
  const answering = useUnsaved(also?.form ?? "") && !!also;
  const waiting = typing || answering;
  const refusal = useUnsavedRefusal(editor?.form ?? "");
  const box = useRef<HTMLFormElement>(null);
  const held = useRef(waiting);
  const focusInHold = useRef(false); // React fires no blur when the focused Simpan is removed with the box, so this stays set
  // The Simpan beside the sign goes away once the edits are stored: focus that was on it would fall to the page, so it moves on to
  // the code field. A save from the SOAP form itself (or a click that focuses nothing, as in Safari) does not move focus.
  useEffect(() => {
    if (held.current && !waiting && focusInHold.current && document.activeElement === document.body)
      box.current?.querySelector<HTMLElement>('input[name="totp_code"], button[type="submit"]')?.focus();
    if (!waiting) focusInHold.current = false;
    held.current = waiting;
  }, [waiting]);
  return (
    <form ref={box} id={editor && signFormId(editor.form)} action={act} key={`t${s.n ?? 0}`} aria-label={label} className="grid min-w-0 gap-2" onSubmit={(e) => { if (waiting) e.preventDefault(); }}>
      {children}<Key />
      {answering && also && (
        <div className="grid min-w-0 gap-2 rounded-lg border border-warning/30 bg-warning-soft/60 p-3">
          <p id={`${id}-a`} className="m-0 font-medium text-foreground">{also.text}</p>
          <Button type="submit" form={also.form} variant="outline" className="justify-self-start">{also.save}</Button>
        </div>
      )}
      {typing && editor && (
        <div className="grid min-w-0 gap-2 rounded-lg border border-warning/30 bg-warning-soft/60 p-3"
          onFocus={() => { focusInHold.current = true; }} onBlur={() => { focusInHold.current = false; }}>
          <p id={`${id}-u`} className="m-0 font-medium text-foreground">Ada perubahan yang belum disimpan. Yang ditandatangani adalah isi yang tersimpan, jadi simpan dulu.</p>
          {/* The editor's own refusal sits by its form, often off screen: it is repeated here, where the doctor is. */}
          {refusal && <p id={`${id}-r`} className="m-0 text-sm text-destructive">{refusal}</p>}
          <Button type="submit" form={editor.form} variant="outline" className="justify-self-start">{editor.save}</Button>
        </div>
      )}
      <TotpField id={id} hint={hint} />
      <FormNotice answer={s} />
      {ask && !waiting
        ? <ConfirmSubmit label="Tanda Tangani" ask={ask} pending={pending} variant="default" />
        : <SubmitButton aria-disabled={waiting} aria-describedby={[answering && `${id}-a`, typing && `${id}-u`, typing && refusal && `${id}-r`].filter(Boolean).join(" ") || undefined}
            className="justify-self-start max-md:w-full" pendingLabel="Menandatangani…">Tanda Tangani</SubmitButton>}
    </form>
  );
}
// The version signed is the one the SOAP form shows (ShownVersion). `parts`: the hash of the marks, verified facts and safety answers of this very page
// (0338), never kept in a state: what this page shows after a refresh is what is signed.
// `late`: the day of the visit is over (rule 112): said before the signature, which then opens no correction window. `closed`: no plan can follow.
export function SignExam({ ids, parts, items, late = false, closed = false }: { ids: Ids; parts: string; items: number; late?: boolean; closed?: boolean }) {
  return (
    <StepUpSign action={signAction} label="Tanda tangani pemeriksaan" editor={{ form: soapFormId(ids.exam), save: "Simpan Pemeriksaan" }}
      also={{ form: safetyFormId(ids.exam), save: "Simpan Jawaban", text: "Jawaban pertanyaan keselamatan belum disimpan. Simpan dulu supaya ikut ditandatangani." }}
      ask={late ? "Hari kunjungan sudah lewat. Setelah ditandatangani, isi pemeriksaan tidak bisa dikoreksi lagi, hanya ditambah adendum. Tetap tanda tangani?" : items === 0 && !closed ? "Belum ada item rencana perawatan. Setelah ditandatangani, rencana tidak dapat ditambah lagi di lembar ini. Tetap tanda tangani?" : undefined}
      hint={"Dari aplikasi autentikator di ponsel Anda; boleh kosong bila Anda memverifikasi dalam 5 menit terakhir. Setelah ditandatangani, pemeriksaan dan rencana perawatan terkunci: " + (late ? "tidak ada masa koreksi, hanya adendum." : "koreksi dalam 2×24 jam, setelah itu hanya adendum.")}>
      <Hidden {...ids} /><input type="hidden" name="parts" value={parts} />
    </StepUpSign>
  );
}

// ── Tambah Adendum (HYG-AUDIT-55, 0169; Permenkes 24/2022 Pasal 30(6)) ─────────────────────────────────
// After 2x24 h a signed record never changes; a doctor adds a signed note under it. The same TOTP step-up as signing. An addendum
// cannot be changed or removed, so the first press only asks (ConfirmSubmit). The text fields are controlled, so a refusal (a wrong
// code) keeps what was typed; they clear after a saved addendum. The key rotates after a known answer only (n, kasir/retry.ts).
export function AddendumForm({ ids }: { ids: Ids }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(addendumAction, {});
  const [body, setBody] = useState("");
  const [reason, setReason] = useState("");
  const [seen, setSeen] = useState(0);
  if ((s.n ?? 0) !== seen) {
    setSeen(s.n ?? 0);
    if (s.ok) { setBody(""); setReason(""); }
  }
  const id = useId();
  return (
    <form action={act} aria-label="Tambah adendum" className="grid min-w-0 gap-3">
      <Hidden {...ids} /><Key key={`k${s.n ?? 0}`} />
      <div className="grid min-w-0 content-start gap-1.5">
        <label htmlFor={`${id}-body`} className={FIELD_LABEL}>Isi adendum</label>
        <textarea id={`${id}-body`} name="body" rows={4} required minLength={3} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)}
          placeholder="Tulis catatan tambahan atau klarifikasi atas rekam medis ini" className={FIELD_TEXTAREA} />
      </div>
      <div className="grid min-w-0 content-start gap-1.5">
        <label htmlFor={`${id}-reason`} className={FIELD_LABEL}>Alasan adendum</label>
        <input id={`${id}-reason`} name="reason" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="Contoh: kode diagnosis perlu diperjelas" className={input} />
      </div>
      <TotpField id={id} hint="Adendum ditandatangani dengan kode autentikator seperti rekam medis; boleh kosong bila Anda memverifikasi dalam 5 menit terakhir." />
      <FormNotice answer={s} />
      <ConfirmSubmit label="Tambah Adendum" variant="default" pending={pending}
        ask="Adendum tersimpan permanen dan tidak dapat diubah atau dihapus. Tambahkan sekarang?" />
    </form>
  );
}

// ── Face & body map ────────────────────────────────────────────────────────────────────────────────
// In-house outline drawings on a 1000 × 1000 viewBox (no third-party art).
const OUTLINE: Record<string, string> = {
  face_front: "M500 80 C300 80 220 240 230 420 C240 600 330 800 500 900 C670 800 760 600 770 420 C780 240 700 80 500 80 Z M380 420 h70 M550 420 h70 M500 470 v110 M430 690 Q500 730 570 690",
  face_left: "M560 80 C380 80 280 240 290 420 C300 520 250 560 220 600 L300 640 C320 760 420 860 560 900 C700 820 760 600 740 400 C730 220 680 80 560 80 Z M330 430 h60 M260 600 L300 600 M360 710 Q400 730 440 700",
  face_right: "M440 80 C620 80 720 240 710 420 C700 520 750 560 780 600 L700 640 C680 760 580 860 440 900 C300 820 240 600 260 400 C270 220 320 80 440 80 Z M610 430 h60 M740 600 L700 600 M640 710 Q600 730 560 700",
  body: "M500 40 a70 70 0 1 0 0.1 0 Z M420 190 h160 l60 300 h-50 l-30 -180 v280 l30 360 h-70 l-40 -330 l-40 330 h-70 l30 -360 v-280 l-30 180 h-50 Z",
};

// Layer marks per DESIGN.md "Face map" (complaint #B04F00 dashed · finding #0B4A5C · action = --tint numbered; no
// token exists for the first two): complaint a dashed ring, finding a solid ring, action a filled disc, all numbered,
// so the layers differ by shape as well as colour (UI-3) and match the table.
const LAYER_MARK: Record<string, { stroke: string; fill: string; text: string; dash?: string }> = {
  keluhan: { stroke: "#B04F00", fill: "var(--surface)", text: "#B04F00", dash: "10 8" },
  pemeriksaan: { stroke: "#0B4A5C", fill: "var(--surface)", text: "#0B4A5C" },
  tindakan: { stroke: "var(--tint)", fill: "var(--tint)", text: "var(--on-tint)" },
};

// Four choices on a phone: two rows of two, never three and a leftover; one under the other when large text no longer fits a pair.
const PAIRS = "max-md:grid max-md:grid-cols-[repeat(auto-fit,minmax(min(100%,max(9.5rem,34%)),1fr))]";
export function FaceMap({ ids, marks, catalog, editable }: { ids: Ids; marks: Mark[]; catalog: { versionId: string; name: string; kind: string }[]; editable: boolean }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(markAction, {});
  const [tpl, setTpl] = useState<string>("face_front");
  const [layer, setLayer] = useState<string>("keluhan");
  // The layer switch on the drawing (17:129, 10:73): one layer, or all of them together.
  const [view, setView] = useState<string>("semua");
  const [pt, setPt] = useState<{ x: number; y: number } | null>(null);
  // GAP-07 round 5: the point stays after a refusal (the typed fields come back in s.values); it clears after a saved point.
  const [seenN, setSeenN] = useState(s.n ?? 0);
  if ((s.n ?? 0) !== seenN) {
    setSeenN(s.n ?? 0);
    if (s.ok) setPt(null);
  }
  const id = useId();
  const numbered = marks.filter((m) => m.template === tpl).map((m, i) => ({ ...m, n: i + 1 }));
  const shown = view === "semua" ? numbered : numbered.filter((m) => m.layer === view);
  const place = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!editable) return;
    const r = e.currentTarget.getBoundingClientRect();
    setPt({ x: Math.round(((e.clientX - r.left) / r.width) * 1000), y: Math.round(((e.clientY - r.top) / r.height) * 1000) });
  };
  // Read-only without a point: the two switches and an empty drawing say nothing more than this line.
  if (!editable && marks.length === 0) return <p className="m-0 text-sm text-muted-foreground">Belum ada titik pada peta wajah dan tubuh.</p>;
  return (
    <div className="@container grid min-w-0 gap-3">
      <div className="grid min-w-0 content-start gap-1"><span id={`${id}-tp`} className="text-sm font-medium text-foreground">Templat peta</span>
        <FormSegmented value={tpl} onValueChange={(v) => { setTpl(v); setPt(null); }} aria-labelledby={`${id}-tp`} className={PAIRS}
          options={Object.entries(MAP_LABEL).map(([k, v]) => ({ value: k, label: v }))} /></div>
      {/* Option values are prefixed so they never collide with the add-point form's layer values on the page. */}
      <div className="grid min-w-0 content-start gap-1"><span id={`${id}-vw`} className="text-sm font-medium text-foreground">Tampilkan lapisan</span>
        <FormSegmented value={view === "semua" ? "semua" : `lihat-${view}`} aria-labelledby={`${id}-vw`} className={PAIRS}
          onValueChange={(v) => { const next = v.replace(/^lihat-/, ""); setView(next); if (next !== "semua") setLayer(next); }}
          options={[{ value: "semua", label: "Semua" }, ...Object.entries(LAYER_LABEL).map(([k, v]) => ({ value: `lihat-${k}`, label: v }))]} /></div>
      <div className="grid min-w-0 gap-4 @min-[44rem]:grid-cols-[320px_minmax(0,1fr)]">
        <svg viewBox="0 0 1000 1000" role="img" aria-label={`Peta ${MAP_LABEL[tpl]}: ${numbered.length} titik${view === "semua" ? "" : `, ${shown.length} pada lapisan ${LAYER_LABEL[view].toLowerCase()}`}`} onClick={place}
          className={`aspect-square w-full max-w-[320px] rounded-[var(--radius-group)] border border-border bg-muted/40 ${editable ? "cursor-crosshair" : ""}`}>
          <path d={OUTLINE[tpl]} fill="none" stroke="var(--label-3)" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
          {shown.map((m) => {
            const k = LAYER_MARK[m.layer] ?? LAYER_MARK.tindakan;
            return (
              <g key={m.id}>
                <circle cx={m.x} cy={m.y} r="26" fill={k.fill} stroke={k.stroke} strokeWidth="6" strokeDasharray={k.dash} />
                <text x={m.x} y={m.y + 11} textAnchor="middle" fontSize="32" fontWeight="700" fill={k.text}>{m.n}</text>
              </g>
            );
          })}
          {pt && <circle cx={pt.x} cy={pt.y} r="26" fill="none" stroke="var(--tint)" strokeWidth="8" />}
        </svg>
        <div className="grid min-w-0 content-start gap-3">
          {shown.length > 0 ? (
            // relative: the hidden words of the last column stay inside the scroll area, not beside the page.
            <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
              <table className="w-full min-w-0 border-collapse text-left text-sm">
                <caption className="sr-only">Titik pada {MAP_LABEL[tpl]}</caption>
                <thead><tr className="h-10 border-b border-border text-sm text-foreground"><th className="px-3 py-2 font-medium">No</th><th className="px-3 py-2 font-medium">Lapisan</th><th className="px-3 py-2 font-medium">Keterangan</th><th className="px-3 py-2 font-medium">Dosis</th>{editable && <th className="px-3 py-2"><span className="sr-only">Aksi</span></th>}</tr></thead>
                <tbody>
                  {shown.map((m) => (
                    <tr key={m.id} className="border-b border-border align-middle transition-colors hover:bg-accent last:border-b-0">
                      <td className="px-3 py-2 tabular-nums">{m.n}</td>
                      <td className="px-3 py-2">{LAYER_LABEL[m.layer]}</td>
                      <td className="px-3 py-2 [overflow-wrap:anywhere]">{m.label}{m.catalog_version_id ? ` · ${catalog.find((c) => c.versionId === m.catalog_version_id)?.name ?? "Produk"}` : ""}</td>
                      <td className="px-3 py-2 whitespace-nowrap tabular-nums">{m.dose_micro != null ? `${formatDose(m.dose_micro)} ${UNIT_LABEL[m.dose_unit!]}` : "-"}</td>
                      {editable && <td className="px-3 py-2"><RemoveMark ids={ids} mark={m.id} n={m.n} /></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className={hintCls}>{view === "semua" ? `Belum ada titik pada ${MAP_LABEL[tpl].toLowerCase()}.` : `Belum ada titik lapisan ${LAYER_LABEL[view].toLowerCase()} pada ${MAP_LABEL[tpl].toLowerCase()}.`}</p>}
          {editable && (
            <form action={act} key={`m${s.n ?? 0}`} aria-label="Tambah titik" className="grid min-w-0 gap-3 border-t border-border pt-4">
              <Hidden {...ids} /><Key /><input type="hidden" name="template" value={tpl} />
              <p className={hintCls}>Ketuk gambar untuk memilih titik, atau isi posisi X/Y (0–1000).</p>
              <div className="grid min-w-0 grid-cols-2 gap-2 items-start">
                <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-x`} className={FIELD_LABEL}>Posisi X</label>
                  <FormInput id={`${id}-x`} lock="digits" maxLength={4} name="x" required pattern="\d{1,4}" value={pt?.x ?? ""} onChange={(e) => setPt({ x: Number(e.target.value) || 0, y: pt?.y ?? 0 })} placeholder="0–1000" /></div>
                <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-y`} className={FIELD_LABEL}>Posisi Y</label>
                  <FormInput id={`${id}-y`} lock="digits" maxLength={4} name="y" required pattern="\d{1,4}" value={pt?.y ?? ""} onChange={(e) => setPt({ x: pt?.x ?? 0, y: Number(e.target.value) || 0 })} placeholder="0–1000" /></div>
              </div>
              <div className="grid min-w-0 content-start gap-1"><span id={`${id}-l`} className="text-sm font-medium text-foreground">Lapisan</span>
                <FormSegmented
                  name="layer"
                  value={layer}
                  // A new point stays visible: a filtered drawing follows the layer being added.
                  onValueChange={(v) => { setLayer(v); if (view !== "semua") setView(v); }}
                  aria-labelledby={`${id}-l`}
                  options={Object.entries(LAYER_LABEL).map(([k, v]) => ({ value: k, label: v }))}
                /></div>
              <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-k`} className={FIELD_LABEL}>Keterangan titik</label>
                <input id={`${id}-k`} name="label" required maxLength={120} defaultValue={s.values?.label} placeholder="Contoh: Komedo area pipi kanan" className={input} /></div>
              {layer === "tindakan" && (
                <>
                  <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-p`} className={FIELD_LABEL}>Produk / layanan (opsional)</label>
                    <FormCombobox id={`${id}-p`} name="version" defaultValue={s.values?.version ?? ""} searchPlaceholder="Cari produk atau layanan…">
                      <option value="">Tanpa produk atau layanan</option>
                      {catalog.filter((c) => c.kind !== "package").map((c) => <option key={c.versionId} value={c.versionId}>{c.name}</option>)}
                    </FormCombobox></div>
                  <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_120px] gap-2">
                    <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-d`} className={FIELD_LABEL}>Dosis titik</label>
                      <FormInput id={`${id}-d`} lock="none" inputMode="decimal" name="dose" required defaultValue={s.values?.dose} placeholder="mis. 4 atau 0,5" /></div>
                    <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-u`} className={FIELD_LABEL}>Satuan</label>
                      <FormSelect id={`${id}-u`} name="dose_unit" defaultValue={s.values?.dose_unit || "unit"}>
                        {Object.entries(UNIT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </FormSelect></div>
                  </div>
                </>
              )}
              <FormNotice answer={s} />
              <Button type="submit" variant="outline" aria-disabled={pending}>Tambah Titik</Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
function RemoveMark({ ids, mark, n }: { ids: Ids; mark: string; n: number }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(removeMarkAction, {});
  return (
    <form action={act} key={`r${s.n ?? 0}`}>
      <Hidden {...ids} /><Key /><input type="hidden" name="mark" value={mark} />
      <Button type="submit" variant="ghost" aria-disabled={pending} aria-label={`Hapus titik ${n}`}>Hapus</Button>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
    </form>
  );
}

// ── Care plans (CLIN-012): several in parallel; items by stage; live prices ───────────────────────────
export function NewPlan({ ids }: { ids: Ids }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(planAction, {});
  const id = useId();
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Rencana baru" className="grid min-w-0 gap-3 border-t border-border pt-4">
      <h3 className="m-0 text-sm font-semibold text-foreground">Rencana baru</h3>
      <Hidden {...ids} /><Key />
      <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-t`} className={FIELD_LABEL}>Nama rencana</label>
        <input id={`${id}-t`} name="title" required minLength={3} maxLength={160} defaultValue={s.values?.title} className={input} placeholder="mis. Program Jerawat" /></div>
      <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-c`} className={FIELD_LABEL}>Kondisi</label>
        <input id={`${id}-c`} name="condition" required minLength={3} maxLength={200} defaultValue={s.values?.condition} placeholder="Contoh: Jerawat inflamasi sedang" className={input} /></div>
      <FormNotice answer={s} />
      <Button type="submit" variant="outline" className="justify-self-start" aria-disabled={pending}>Buat Rencana</Button>
    </form>
  );
}

export function PlanCard({ ids, plan, catalog, editable, consent }: {
  ids: Ids; plan: Plan; catalog: CatalogOption[]; editable: boolean; consent?: { tone: StatusTone; label: string };
}) {
  const total = plan.items.reduce((a, i) => a + (i.refused || i.held ? 0 : i.line_total ?? 0), 0); // what the patient refuses is not sold
  const stages = [...new Set(plan.items.map((i) => i.stage))].sort((a, b) => a - b);
  return (
    <section aria-label={plan.title} className={PART}>
      <div className="grid min-w-0 gap-0.5">
        <h3 className="m-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{plan.title}</h3>
        {plan.condition && <p className={hintCls}>Kondisi: {plan.condition}</p>}
        {consent && <StatusBadge tone={consent.tone} className="max-w-full items-start justify-self-start whitespace-normal text-left">{`Persetujuan tindakan: ${consent.label}`}</StatusBadge>}
      </div>
      {plan.items.length === 0 ? <p className={hintCls}>Belum ada item.</p> : stages.map((st) => (
        <div key={st} className="grid min-w-0 max-w-[35em] content-start gap-1">
          <p className="m-0 text-xs font-medium text-muted-foreground">Tahap {st}</p>
          <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
            {plan.items.filter((i) => i.stage === st).map((i) => (
              <li key={i.id} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border py-1">
                <span className="min-w-0 grow basis-[12rem] [overflow-wrap:anywhere]">{i.name} × {i.qty}{i.dose_micro != null ? ` · ${formatDose(i.dose_micro)} ${UNIT_LABEL[i.dose_unit!]}` : ""}{i.note ? ` · ${i.note}` : ""}</span>
                {i.refused && <StatusBadge tone="neutral">Ditolak pasien</StatusBadge>}
                {i.held && <StatusBadge tone="danger">Ditahan dokter</StatusBadge>}
                {i.rx && <StatusBadge tone="warning">Perlu resep dokter</StatusBadge>}
                <span className="whitespace-nowrap tabular-nums">{rupiah(i.line_total)}</span>
                {editable && <RemoveItem ids={ids} item={i.id} name={i.name} />}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="m-0 flex max-w-[35em] justify-between font-semibold"><span>Perkiraan total</span><span className="tabular-nums">{rupiah(total)}</span></p>
      <p className={hintCls}>Harga mengikuti harga cabang saat ini; harga dikunci saat tagihan dibuat.</p>
      {editable && <AddItem ids={ids} plan={plan.id} catalog={catalog} next={(stages.at(-1) ?? 1)} />}
      {editable && <ClosePlan ids={ids} plan={plan.id} title={plan.title} />}
    </section>
  );
}
function AddItem({ ids, plan, catalog, next }: { ids: Ids; plan: string; catalog: CatalogOption[]; next: number }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(itemAction, {});
  const id = useId();
  return (
    <Disclosure summary="Tambah item">
      <form action={act} key={`i${s.n ?? 0}`} aria-label="Tambah item rencana" className="grid min-w-0 gap-3 pt-2">
        <Hidden {...ids} /><Key /><input type="hidden" name="plan" value={plan} />
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-v`} className={FIELD_LABEL}>Item katalog</label>
          <FormCombobox id={`${id}-v`} name="version" required defaultValue={s.values?.version ?? ""} searchPlaceholder="Cari produk atau layanan…">
            <option value="" disabled>Pilih layanan, produk atau paket</option>
            {catalog.filter((c) => c.kind !== "material").map((c) => <option key={c.versionId} value={c.versionId}>{c.name}</option>)}
          </FormCombobox></div>
        <div className="grid min-w-0 grid-cols-2 gap-2 items-start">
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-s`} className={FIELD_LABEL}>Tahap</label>
            <FormInput id={`${id}-s`} lock="digits" maxLength={2} name="stage" required pattern="\d{1,2}" defaultValue={s.values?.stage ?? next} placeholder="1" /></div>
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-q`} className={FIELD_LABEL}>Jumlah</label>
            <FormInput id={`${id}-q`} lock="digits" maxLength={4} name="qty" required pattern="\d{1,4}" defaultValue={s.values?.qty ?? 1} placeholder="1" /></div>
        </div>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_120px] gap-2">
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-d`} className={FIELD_LABEL}>Dosis (opsional)</label>
            <FormInput id={`${id}-d`} lock="none" inputMode="decimal" name="dose" defaultValue={s.values?.dose} placeholder="Contoh: 0,5" /></div>
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-u`} className={FIELD_LABEL}>Satuan</label>
            <FormSelect id={`${id}-u`} name="dose_unit" defaultValue={s.values?.dose_unit || "ml"}>
              {Object.entries(UNIT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </FormSelect></div>
        </div>
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-n`} className={FIELD_LABEL}>Catatan (opsional)</label>
          <input id={`${id}-n`} name="note" maxLength={500} defaultValue={s.values?.note} placeholder="Tambahkan catatan (opsional)" className={input} /></div>
        <FormNotice answer={s} />
        <Button type="submit" variant="outline" aria-disabled={pending}>Tambah ke Rencana</Button>
      </form>
    </Disclosure>
  );
}
function RemoveItem({ ids, item, name }: { ids: Ids; item: string; name: string }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(removeItemAction, {});
  return (
    <form action={act} key={`x${s.n ?? 0}`}>
      <Hidden {...ids} /><Key /><input type="hidden" name="item" value={item} />
      <Button type="submit" variant="ghost" aria-disabled={pending} aria-label={`Hapus ${name} dari rencana`}>Hapus</Button>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
    </form>
  );
}
// Hentikan Rencana is final (plan_close): it asks once more before it is sent (HYG-AUDIT-22 P2, as Tolak / Tarik do).
function ClosePlan({ ids, plan, title }: { ids: Ids; plan: string; title: string }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(closePlanAction, {});
  const [stopping, setStopping] = useState(false);
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label={`Tutup ${title}`} className="flex min-w-0 flex-wrap items-center gap-2">
      <Hidden {...ids} /><Key /><input type="hidden" name="plan" value={plan} />
      {stopping ? (
        <>
          <p className="m-0 basis-full text-sm">{`Hentikan ${title}? Rencana yang dihentikan tidak dapat dilanjutkan.`}</p>
          <SubmitButton name="state" value="stopped" variant="destructive" pendingLabel="Menghentikan…">Ya, Hentikan</SubmitButton>
          <Button type="button" variant="outline" onClick={() => setStopping(false)}>Batal</Button>
        </>
      ) : (
        <div className="-ml-4 flex min-w-0 flex-wrap">
          <Button type="submit" name="state" value="completed" variant="ghost" aria-disabled={pending}>Tandai Selesai</Button>
          <Button type="button" variant="ghost" className="text-destructive" onClick={() => setStopping(true)}>Hentikan Rencana</Button>
        </div>
      )}
      <FormNotice answer={s} />
    </form>
  );
}

// Kirim ke Kasir (HYG-AUDIT-22; 19:87, C-01): the examining doctor of a visit without a BC confirms the plan items
// the patient takes, with their quantity, as the visit's selection. Packages are bought at the Kasir (not selectable).
// The key survives an unknown outcome (the action keeps n and returns the chosen rows), and rotates after an answer.
export function SendToKasir({ ctx, visit, plans }: { ctx: RenderedContext; visit: string; plans: Plan[] }) {
  const [s, act] = useActionState<RxState, FormData>(sendToKasirAction, {});
  const id = useId();
  const v = s.values;
  const rows = plans.flatMap((p) => p.items.map((i) => ({ plan: p.title, ...i })));
  return (
    <form action={act} key={`k${s.n ?? 0}`} aria-label="Kirim pilihan pasien ke Kasir" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
      <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
        {rows.map((r) => {
          const selectable = !r.refused && !r.held && !r.rx && (r.kind === "service" || r.kind === "product");
          return (
            <li key={r.id} className="grid min-w-0 gap-2 rounded-md border border-border p-3 sm:grid-cols-[minmax(0,1fr)_8rem] sm:items-center">
              <label className="flex min-h-[44px] min-w-0 items-center gap-2">
                <input type="checkbox" name="item" value={r.id} defaultChecked={v ? v[`item_${r.id}`] === "1" : selectable} disabled={!selectable} className="size-5 shrink-0" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-semibold">{r.name}</span>
                  <span className={`block ${hintCls}`}>{`${r.plan} · tahap ${r.stage}${r.unit_price != null ? ` · ${rupiah(r.unit_price)} / satuan` : ""}${r.refused ? " · ditolak pasien" : r.held ? " · ditahan dokter" : r.rx ? " · obat ini lewat resep, tulis di bagian Resep" : selectable ? "" : " · paket dibeli di Kasir"}`}</span>
                </span>
              </label>
              {selectable && (
                <div className="grid min-w-0 content-start gap-1">
                  <label htmlFor={`${id}-${r.id}`} className={hintCls}>Jumlah</label>
                  <FormInput id={`${id}-${r.id}`} name={`qty_${r.id}`} lock="none" inputMode="decimal" maxLength={13} defaultValue={v?.[`qty_${r.id}`] ?? formatQtyId(r.qty)} className="tabular-nums" />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <FormNotice answer={s} />
      <SubmitButton className="justify-self-end max-md:w-full" pendingLabel="Mengirim…">Konfirmasi & Kirim ke Kasir</SubmitButton>
    </form>
  );
}
