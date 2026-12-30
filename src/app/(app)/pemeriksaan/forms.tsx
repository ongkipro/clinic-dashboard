"use client";
// Pemeriksaan forms (UX-8, PR-10; T-052). Every write form posts its rendered context (HYG-009 B2-1) and fresh
// idempotency keys (remounted after every answer: n). The face map: an in-house SVG per template (no third-party
// art); a tap places the point in integer permille of the drawing; the same form has numeric X/Y fields as the
// keyboard path, and the points are listed in a table.
import Link from "next/link";
import { Stethoscope } from "lucide-react";
import { Fragment, useActionState, useEffect, useId, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Notice } from "../../../components/ui/notice";
import { useOpenFocus } from "../../../components/ui/open-focus";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { Mark, Plan, SheetFact } from "../../../modules/clinical/exam/exam";
import type { RenderedContext } from "../../../modules/org/context/context";
import { ConfirmSubmit } from "../kasir/confirm";
import { given, OFF_HINT, OFF_LABEL, type OffReason, openFirst, restOf, stateText, tickedAtFirst } from "../../../modules/clinical/exam/plan-state";
import { ChoiceRow, PaidBefore } from "../pendampingan/choice-rows";
import {
  addendumAction, closePlanAction, correctAction, type ExamState, itemAction, markAction, openAction, planAction, planDetailsAction, removeItemAction, removeMarkAction, type RxState, saveAction,
  sendToKasirAction, signAction, verifyAction, verifyAllAction,
} from "./actions";
import type { CatalogOption } from "./data";
import {
  formatDose, formatVital, ICD10, ICD10_LIST_PATTERN, ICD10_MAX, isNegated, isToxin, LAYER_LABEL, MAP_LABEL, needsNewest, rupiah, SECTION_LABEL, templateFields, TEMPLATE_LABEL, templatesOf, UNIT_LABEL, VITALS,
} from "./labels";
import { LoadNewest } from "./load-newest";
import { doseText, Outline } from "./point-map";
import { soapFormId } from "./part-ids";
import { conditionFrom, planTitle } from "./plan-name";
import { isNotKnown } from "./safety";
import { type Safety, SafetyFields } from "./safety-fields";
import { PART } from "./section";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { useTrackUnsaved, useUnsaved, useUnsavedRefusal, useUnsavedUnder } from "../../../components/ui/unsaved";
import { FormNotice } from "../../../components/ui/form-notice";
import { Key } from "../../../components/ui/form-key";
import { Field } from "../../../components/ui/field";
import { type Goals, longDay, type PlanExtra, type PlanSession, plusDays, shortDay, stageDay, tooClose } from "../../../modules/clinical/plans/words";
import { pointTotals } from "../../../modules/treatment/point-sums";
import { PlanTimeline } from "./plan-timeline";

const input = FIELD_INPUT;
const hintCls = "m-0 text-xs text-muted-foreground";
type Ids = { ctx: RenderedContext; visit: string; exam: string };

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
  const { form: formRef, opener: openerRef } = useOpenFocus<HTMLDivElement>(fixing !== null);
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
          <Button ref={openerRef} type="button" variant="ghost" onClick={() => setFixing({ shown: fact.shown })}>Koreksi</Button>
          {/* An allergy that warns is cleared in the red box, with its reason (_alergi/forms.tsx, rule 109); an answer that names none here. */}
          {fact.kind === "allergy" && !cleared && now !== "Tidak ada alergi" && (isNegated(now) || isNotKnown(now)) &&
            <Button type="submit" name="clear" value="1" variant="ghost" aria-disabled={pending}>Tidak ada alergi</Button>}
        </div>
      ) : (
        <div ref={formRef} className="grid min-w-0 gap-2">
          <label htmlFor={`${id}-v`} className={FIELD_LABEL}>Koreksi {label.toLowerCase()}</label>
          <input id={`${id}-v`} name="value" maxLength={500} defaultValue={s.values?.value || now} placeholder={`Tulis koreksi ${label.toLowerCase()}`} className={input} />
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="submit" name="decision" value="corrected" variant="outline" aria-disabled={pending}>Simpan Koreksi</Button>
            <Button type="button" variant="outline" onClick={() => setFixing(null)}>Batal</Button>
          </div>
        </div>
      )}
      <FormNotice answer={s} />
    </form>
  );
}

/** One press for every fact that is not decided yet (AU-clinical-8). `facts`: without the allergies that warn, which are decided in the red box. The button says
 *  the allergy answer, so nobody confirms it unread. */
export function VerifyAll({ ids, facts }: { ids: Ids; facts: SheetFact[] }) {
  const [s, act] = useActionState<ExamState, FormData>(verifyAllAction, {});
  const allergy = facts.filter((f) => f.kind === "allergy").map((f) => (isNegated(f.value) ? "tidak ada" : f.value.toLowerCase()));
  if (facts.length < 2) return s.ok && facts.length === 0 ? <FormNotice answer={s} /> : null; // the marks took the list away; its answer stays
  return (
    <form action={act} aria-label="Semua catatan benar" className="grid min-w-0 gap-2">
      <Hidden {...ids} /><Key key={s.n ?? 0} />
      {facts.map((f) => <Fragment key={f.id}><input type="hidden" name="fact" value={f.id} /><input type="hidden" name="shown" value={f.shown} /></Fragment>)}
      <SubmitButton variant="outline" className="h-auto max-w-full justify-self-start whitespace-normal text-left">{`Semua Benar${allergy.length > 0 ? ` (alergi: ${allergy.join(", ")})` : ""}`}</SubmitButton>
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
// HYG-AUDIT-90: the stored version of the text an editor shows. Another action on the page refreshes the props, but the editor keeps
// showing the text it was loaded with, so the version moves only with the editor's own successful save. The editor renders it into the
// sign form (`form=`), beside the text it stands for.
const signFormId = (editor: string) => `${editor}-ttd`;
export function useShownVersion(answer: { ok?: string; n?: number; shown?: string }, stored: string): string {
  const [shown, setShown] = useState(stored);
  const [seen, setSeen] = useState(answer.n ?? 0);
  if ((answer.n ?? 0) !== seen) {
    setSeen(answer.n ?? 0);
    if (answer.ok) setShown(answer.shown ?? stored);
  }
  return shown;
}
export const ShownVersion = ({ editor, version }: { editor: string; version: string }) => <input type="hidden" form={signFormId(editor)} name="shown" value={version} />;
const CHIP = "inline-flex min-h-[var(--target)] max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-sm shadow-xs transition-colors hover:bg-accent has-[:checked]:border-primary has-[:checked]:bg-tint-select has-[:checked]:text-tint-ink";
/** `safety`: the questions the doctor still has to ask, saved with the examination. Vital signs and the rare codes stay folded until they are needed; a fold
 *  names what is stored in it. `skin`: the Fitzpatrick type of the last signed examination. Offered, never filled in: the doctor presses "Masih Sama". */
export function SoapForm({ ids, exam, correct = false, skin, safety }: { ids: Ids; exam: Exam; correct?: boolean; skin?: { value: string; text: string }; safety?: Safety }) {
  const [s, act] = useActionState<ExamState, FormData>(correct ? correctAction : saveAction, {});
  const [templates, setTemplates] = useState(() => templatesOf(exam.template_key, exam.template_values));
  const [skinAt, setSkinAt] = useState<ExamState | null>(null); // the answer that stood when "Masih Sama" was pressed: after a newer one the field shows what was sent
  const sameSkin = skinAt === s;
  const id = useId();
  const formId = correct ? `${soapFormId(ids.exam)}-koreksi` : soapFormId(ids.exam);
  const ref = useRef<HTMLFormElement>(null);
  useTrackUnsaved(formId, ref, s);
  const shown = useShownVersion(s, correct ? String(exam.version ?? "") : exam.updated_at);
  // After a refusal the fields default to what was typed (actions.ts keepSoap), so React's reset keeps them; otherwise the stored exam.
  const typed = s.values;
  // A field the refused post did not carry (another template's fields) keeps its stored value.
  const val = (k: string, stored: string) => (typed && k in typed ? typed[k] : stored);
  const ticked = (c: string) => (typed ? (typed.icd ?? "").split(",").includes(c) : exam.icd10_codes.includes(c));
  // The ten most common codes (labels.ts keeps them first) and every ticked one in view; the rest and the free codes in a fold.
  const near = ([c]: [string, string], i: number) => i < 10 || ticked(c);
  const written = exam.icd10_codes.filter((c) => !ICD10.some(([k]) => k === c));
  const chip = ([c, name]: [string, string]) => (
      <label key={c} className={CHIP}>
        <input type="checkbox" name="icd" value={c} defaultChecked={ticked(c)} className="size-4 shrink-0 accent-primary" />
        <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-semibold">{c}</span> {name}</span>
      </label>
  );
  return (
    <form ref={ref} id={formId} action={act} autoComplete="off" aria-label={correct ? "Koreksi rekam medis" : "Pemeriksaan SOAP"} className="@container grid min-w-0 gap-4">
      <Hidden {...ids} /><Key key={`k${s.n ?? 0}`} />
      <input type="hidden" name="seen" value={shown} />
      {!correct && <ShownVersion editor={formId} version={shown} />}
      <div className="grid min-w-0 content-start gap-1.5">
        <span id={`${id}-t`} className={FIELD_LABEL}>Templat pemeriksaan</span>
        <div role="group" aria-labelledby={`${id}-t`} className="flex min-w-0 flex-wrap gap-2">
          {Object.entries(TEMPLATE_LABEL).map(([k, v]) => (
            <label key={k} className={CHIP}>
              <input type="checkbox" name="template_key" value={k} defaultChecked={typed ? (typed.template_key ?? "").split(",").includes(k) : templates.includes(k)} className="size-4 shrink-0 accent-primary"
                onChange={(e) => { const on = e.target.checked; setTemplates((now) => (on ? [...now, k] : now.filter((t) => t !== k))); }} />
              {v}
            </label>
          ))}
        </div>
      </div>
      {templates.length > 0 && (
        <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
          <legend className="mb-1 text-sm font-semibold text-foreground">Penilaian {templates.map((t) => TEMPLATE_LABEL[t]).join(", ")}</legend>
          {templateFields(templates).map((f) => (
            <div key={f.key} className="grid min-w-0 content-start gap-1">
              <label htmlFor={`${id}-${f.key}`} className={FIELD_LABEL}>{f.label}</label>
              {f.options ? (
                <FormSelect key={f.key === "fitzpatrick" && sameSkin ? "sama" : f.key} id={`${id}-${f.key}`} name={`tv_${f.key}`} defaultValue={f.key === "fitzpatrick" && sameSkin && skin ? skin.value : val(`tv_${f.key}`, exam.template_values[f.key] ?? "")}>
                  <option value="">Belum diisi</option>
                  {f.options.map((o) => <option key={o} value={o}>{o.replace("_", " ")}</option>)}
                </FormSelect>
              ) : (
                <FormInput id={`${id}-${f.key}`} lock="digits" maxLength={3} name={`tv_${f.key}`} pattern="\d{1,3}" defaultValue={val(`tv_${f.key}`, exam.template_values[f.key] ?? "")} placeholder="0" />
              )}
              {f.key === "fitzpatrick" && skin && !skinAt && !exam.template_values.fitzpatrick && (
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <p className={hintCls}>{`${skin.text}. Masih sama?`}</p>
                  <Button type="button" variant="outline" size="sm" onClick={() => setSkinAt(s)}>Masih Sama</Button>
                </div>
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
      {safety && safety.questions.length > 0 && <SafetyFields {...safety} answer={s} />}
      <Disclosure open={!!typed} summary={<>Tanda vital <span className="font-normal text-muted-foreground">{VITALS.filter((v) => exam.vitals[v.key] != null).map((v) => `${v.label} ${formatVital(v.key, exam.vitals[v.key])} ${v.unit}`).join(" · ") || "belum diisi"}</span></>}>
      <fieldset aria-label="Tanda vital" className="m-0 grid min-w-0 gap-3 border-0 p-0 pb-1 pt-2 sm:grid-cols-2 @min-[44rem]:grid-cols-3">
        {VITALS.map((v) => (
          <div key={v.key} className="grid min-w-0 content-start gap-1">
            <label htmlFor={`${id}-${v.key}`} className={FIELD_LABEL}>{v.label} <span className={hintCls}>({v.unit})</span></label>
            {/* Temperature is typed in °C with one decimal ("36,5"); stored as tenths (suhu_c10). */}
            {v.key === "suhu_c10"
              ? <FormInput id={`${id}-${v.key}`} lock="decimal" maxLength={4} name={`vital_${v.key}`} inputMode="decimal" defaultValue={val(`vital_${v.key}`, exam.vitals[v.key] != null ? formatVital(v.key, exam.vitals[v.key]) : "")} placeholder="Contoh: 36,5" />
              : <FormInput id={`${id}-${v.key}`} lock="digits" maxLength={4} name={`vital_${v.key}`} pattern="\d{1,4}" defaultValue={val(`vital_${v.key}`, exam.vitals[v.key] != null ? String(exam.vitals[v.key]) : "")} placeholder={`Contoh: ${({ td_sistolik: 120, td_diastolik: 80, nadi: 80, berat_kg: 55 } as Record<string, number>)[v.key]}`} />}
          </div>
        ))}
      </fieldset>
      </Disclosure>
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="mb-1 text-sm font-semibold text-foreground">Diagnosis (ICD-10)</legend>
        <p className={hintCls}>Paling banyak {ICD10_MAX} kode.</p>
        <div className="flex min-w-0 flex-wrap gap-2">{ICD10.filter(near).map(chip)}</div>
        <Disclosure open={!!typed} summary="Kode lain">
        <div className="grid min-w-0 gap-3 pb-1 pt-2">
        <div className="flex min-w-0 flex-wrap gap-2">{ICD10.filter((x, i) => !near(x, i)).map(chip)}</div>
        <div className="grid min-w-0 content-start gap-1.5">
          <label htmlFor={`${id}-icd-lain`} className={FIELD_LABEL}>Kode ICD-10 lain</label>
          {/* The browser blocks a malformed list before submit: a server refusal would reset the form and lose unsaved SOAP text
              (React form actions reset uncontrolled fields; REVIEW-W7-final M1). The server keeps the same check (parseIcd10List). */}
          {/* The saved diagnosis order is its SATUSEHAT Condition rank: kept for codes that stay, new codes follow (DEC-156). */}
          <input type="hidden" name="icd_saved" value={exam.icd10_codes.join(",")} />
          <input id={`${id}-icd-lain`} name="icd_lain" maxLength={120} autoCapitalize="characters" spellCheck={false} aria-describedby={`${id}-icd-lain-hint`}
            pattern={ICD10_LIST_PATTERN} title="Kode ICD-10 dipisah koma, contoh: L65.9, Z41.1"
            defaultValue={val("icd_lain", written.join(", "))} placeholder="Contoh: L65.9, L60.0" className={input} />
          <p id={`${id}-icd-lain-hint`} className={hintCls}>Pisahkan dengan koma. Nama diagnosis untuk kode di luar daftar singkat tidak ditampilkan.</p>
        </div>
        </div>
        </Disclosure>
        {written.length > 0 && <p className={hintCls}>{`Kode lain yang tersimpan: ${written.join(", ")}`}</p>}
      </fieldset>
      {correct && (
        <div className="grid min-w-0 content-start gap-1.5">
          <label htmlFor={`${id}-reason`} className={FIELD_LABEL}>Alasan koreksi</label>
          <textarea id={`${id}-reason`} name="reason" rows={2} required minLength={3} maxLength={500} defaultValue={typed?.reason} placeholder="Tulis alasan koreksi" className={FIELD_TEXTAREA} />
        </div>
      )}
      {correct && <TotpField id={id} hint={CORRECT_TOTP_HINT} />}
      <FormNotice answer={s}>{needsNewest(s.error) && <LoadNewest />}</FormNotice>
      {/* the draft is saved from the foot of the sheet, which stays in view (parts.tsx) */}
      {correct && <SubmitButton className="justify-self-end max-md:w-full">Simpan Koreksi</SubmitButton>}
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
      <FormInput id={`${id}-otp`} name="totp_code" lock="digitCode" maxLength={6} pattern="[0-9]{6}" autoComplete="one-time-code"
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
export const CORRECT_TOTP_HINT = "6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir.";
// `editor`: the form whose stored text is signed (HYG-AUDIT-86). While it shows unsaved edits the sign waits (aria-disabled, the
// submit cancelled) and names why, with that form's own Simpan button beside it (`form=` submits the editor, not this form).
// `ask`: asked once before signing (ConfirmSubmit), e.g. a visit without plan items, since signing locks the plan.
export function StepUpSign({ action, label, hint, children, editor, ask }: {
  action: (p: SignState, f: FormData) => Promise<SignState>; label: string; hint: string; children: React.ReactNode;
  editor?: { form: string; save: string; /** other editors whose ids begin with `under` */ also?: { under: string; save: string } }; ask?: string;
}) {
  const [s, act, pending] = useActionState<SignState, FormData>(action, {});
  const id = useId();
  const own = useUnsaved(editor?.form ?? "") && !!editor;
  const other = useUnsavedUnder(editor?.also?.under ?? ""); // a second editor on the page that the signature locks as well
  const waiting = own || other !== undefined;
  const editing = editor && (own || !other ? { form: editor.form, save: editor.save } : { form: other, save: editor.also!.save });
  const refusal = useUnsavedRefusal(editing?.form ?? "");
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
      {waiting && editor && (
        <Notice tone="todo" onFocus={() => { focusInHold.current = true; }} onBlur={() => { focusInHold.current = false; }}>
          <div className="grid min-w-0 gap-2 font-normal text-foreground">
            <p id={`${id}-u`} className="m-0 font-medium text-foreground">Ada perubahan yang belum disimpan. Simpan dulu supaya ikut ditandatangani.</p>
            {/* The editor's own refusal sits by its form, often off screen: it is repeated here, where the doctor is. */}
            {refusal && <p id={`${id}-r`} className="m-0 text-sm text-destructive">{refusal}</p>}
            <Button type="submit" form={editing!.form} variant="outline" className="justify-self-start">{editing!.save}</Button>
          </div>
        </Notice>
      )}
      <TotpField id={id} hint={hint} />
      <FormNotice answer={s} />
      {ask && !waiting
        ? <ConfirmSubmit label="Tanda Tangani" ask={ask} pending={pending} variant="default" />
        : <SubmitButton aria-disabled={waiting} aria-describedby={[waiting && `${id}-u`, waiting && refusal && `${id}-r`].filter(Boolean).join(" ") || undefined}
            className="justify-self-start max-md:w-full" pendingLabel="Menandatangani…">Tanda Tangani</SubmitButton>}
    </form>
  );
}
// The version signed is the one the SOAP form shows (ShownVersion). `parts`: the hash of the marks, verified facts and safety answers of this very page
// (0338), never kept in a state: what this page shows after a refresh is what is signed.
// `late`: the day of the visit is over (rule 112): said before the signature, which then opens no correction window. `closed`: no plan can follow.
export function SignExam({ ids, parts, items, late = false, closed = false }: { ids: Ids; parts: string; items: number; late?: boolean; closed?: boolean }) {
  const warn = [
    late && "Hari kunjungan sudah lewat. Setelah ditandatangani, isi pemeriksaan tidak bisa dikoreksi lagi, hanya ditambah adendum.",
    items === 0 && !closed && "Belum ada item rencana perawatan. Setelah ditandatangani, rencana tidak dapat ditambah lagi di lembar ini.",
  ].filter(Boolean);
  return (
    <StepUpSign action={signAction} label="Tanda tangani pemeriksaan" editor={{ form: soapFormId(ids.exam), save: "Simpan Pemeriksaan", also: { under: timingFormId(ids.exam), save: "Simpan Waktu" } }}
      ask={warn.length ? `${warn.join(" ")} Tetap tanda tangani?` : undefined}
      hint={"6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir. Setelah ditandatangani, pemeriksaan dan rencana perawatan terkunci: " + (late ? "tidak ada masa koreksi, hanya adendum." : "koreksi dalam 2×24 jam, setelah itu hanya adendum.")}>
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
      <TotpField id={id} hint="6 angka dari aplikasi autentikator. Boleh kosong bila Anda memasukkannya dalam 5 menit terakhir." />
      <FormNotice answer={s} />
      <ConfirmSubmit label="Tambah Adendum" variant="default" pending={pending}
        ask="Adendum tersimpan permanen dan tidak dapat diubah atau dihapus. Tambahkan sekarang?" />
    </form>
  );
}

// ── Face & body map ────────────────────────────────────────────────────────────────────────────────

// Layer marks per DESIGN.md "Face map" (complaint #B04F00 dashed · finding #0B4A5C · action = --tint numbered; no
// token exists for the first two): complaint a dashed ring, finding a solid ring, action a filled disc, all numbered,
// so the layers differ by shape as well as colour (UI-3) and match the table.
const LAYER_MARK: Record<string, { stroke: string; fill: string; text: string; dash?: string }> = {
  keluhan: { stroke: "#B04F00", fill: "var(--surface)", text: "#B04F00", dash: "10 8" },
  pemeriksaan: { stroke: "#0B4A5C", fill: "var(--surface)", text: "#0B4A5C" },
  tindakan: { stroke: "var(--tint)", fill: "var(--tint)", text: "var(--on-tint)" },
};

// Four choices on a phone: two rows of two, never three and a leftover; one under the other when large text no longer fits a pair.
const PAIRS = "max-md:grid max-md:grid-cols-[repeat(auto-fit,minmax(min(100%,max(8.25rem,34%)),1fr))]";
export function FaceMap({ ids, marks, catalog, editable }: { ids: Ids; marks: Mark[]; catalog: { versionId: string; name: string; kind: string; off?: OffReason }[]; editable: boolean }) {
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
      <div className="grid min-w-0 content-start gap-1"><span id={`${id}-vw`} className="text-sm font-medium text-foreground">Tampilkan jenis titik</span>
        <FormSegmented value={view === "semua" ? "semua" : `lihat-${view}`} aria-labelledby={`${id}-vw`} className={PAIRS}
          onValueChange={(v) => { const next = v.replace(/^lihat-/, ""); setView(next); if (next !== "semua") setLayer(next); }}
          options={[{ value: "semua", label: "Semua" }, ...Object.entries(LAYER_LABEL).map(([k, v]) => ({ value: `lihat-${k}`, label: v }))]} /></div>
      <div className="grid min-w-0 gap-4 @min-[44rem]:grid-cols-[minmax(320px,2fr)_minmax(0,3fr)]">
        <svg viewBox="0 0 1000 1000" role="img" aria-label={`Peta ${MAP_LABEL[tpl]}: ${numbered.length} titik${view === "semua" ? "" : `, ${shown.length} dengan jenis ${LAYER_LABEL[view].toLowerCase()}`}`} onClick={place}
          className={`aspect-square w-full max-w-[440px] rounded-[var(--radius-group)] border border-border bg-muted/40 ${editable ? "cursor-crosshair" : ""}`}>
          <Outline template={tpl} />
          {shown.map((m) => {
            const k = LAYER_MARK[m.layer] ?? LAYER_MARK.tindakan;
            return (
              <g key={m.id} className="map-point">
                <circle cx={m.x} cy={m.y} r="26" fill={k.fill} stroke={k.stroke} strokeWidth="6" strokeDasharray={k.dash} />
                <text x={m.x} y={m.y + 11} textAnchor="middle" fontSize="32" fontWeight="700" fill={k.text}>{m.n}</text>
              </g>
            );
          })}
          {pt && <circle key={`${pt.x}-${pt.y}`} cx={pt.x} cy={pt.y} r="26" fill="none" stroke="var(--tint)" strokeWidth="8" className="map-point" />}
        </svg>
        <div className="grid min-w-0 content-start gap-3">
          {shown.length > 0 ? (
            // relative: the hidden words of the last column stay inside the scroll area, not beside the page.
            <div className="relative overflow-x-auto rounded-lg border border-border bg-card">
              <table className="w-full min-w-0 border-collapse text-left text-sm">
                <caption className="sr-only">Titik pada {MAP_LABEL[tpl]}</caption>
                <thead><tr className="h-10 border-b border-border text-sm text-foreground"><th className="px-3 py-2 font-medium">No</th><th className="px-3 py-2 font-medium">Jenis</th><th className="px-3 py-2 font-medium">Keterangan</th><th className="px-3 py-2 font-medium">Dosis</th>{editable && <th className="px-3 py-2"><span className="sr-only">Aksi</span></th>}</tr></thead>
                <tbody>
                  {shown.map((m) => (
                    <tr key={m.id} className="border-b border-border align-middle last:border-b-0">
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
          ) : <p className={hintCls}>{view === "semua" ? `Belum ada titik pada ${MAP_LABEL[tpl].toLowerCase()}.` : `Belum ada titik ${LAYER_LABEL[view].toLowerCase()} pada ${MAP_LABEL[tpl].toLowerCase()}.`}</p>}
          {editable && (
            <form action={act} key={`m${s.n ?? 0}`} aria-label="Tambah titik" className="grid min-w-0 gap-3 border-t border-border pt-4"
              // Saved without a point: the browser cannot show its message on a folded field, and the button would seem dead.
              onInvalidCapture={(e) => { const fold = (e.target as HTMLElement).closest("details"); if (fold) fold.open = true; }}>
              <Hidden {...ids} /><Key /><input type="hidden" name="template" value={tpl} />
              <p className={hintCls}>{pt ? "Titik sudah dipilih di gambar. Isi keterangannya." : "Ketuk gambar untuk memilih titik, atau isi posisinya dengan angka."}</p>
              <Disclosure summary="Posisi dengan angka">
              <div className="grid min-w-0 grid-cols-2 items-start gap-2 pt-1">
                <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-x`} className={FIELD_LABEL}>Posisi dari kiri</label>
                  <FormInput id={`${id}-x`} lock="digits" maxLength={4} name="x" required pattern="\d{1,4}" value={pt?.x ?? ""} onChange={(e) => setPt({ x: Number(e.target.value) || 0, y: pt?.y ?? 0 })} placeholder="0–1000" /></div>
                <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-y`} className={FIELD_LABEL}>Posisi dari atas</label>
                  <FormInput id={`${id}-y`} lock="digits" maxLength={4} name="y" required pattern="\d{1,4}" value={pt?.y ?? ""} onChange={(e) => setPt({ x: pt?.x ?? 0, y: Number(e.target.value) || 0 })} placeholder="0–1000" /></div>
              </div>
              </Disclosure>
              <div className="grid min-w-0 content-start gap-1"><span id={`${id}-l`} className="text-sm font-medium text-foreground">Jenis titik</span>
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
                      {catalog.filter((c) => c.kind !== "package" && !c.off).map((c) => <option key={c.versionId} value={c.versionId}>{c.name}</option>)}
                    </FormCombobox></div>
                  <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_120px] gap-2">
                    <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-d`} className={FIELD_LABEL}>Dosis titik</label>
                      <FormInput id={`${id}-d`} lock="none" inputMode="decimal" name="dose" required defaultValue={s.values?.dose} placeholder="Contoh: 4 atau 0,5" /></div>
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
// The diagnosis is typed once (AU-clinical-7): Kondisi is proposed from the Asesmen on this page, also before it is saved, and the name from Kondisi. Both can
// be changed; what the doctor typed is never replaced. `assessment` null: a plan was made in this examination already, so nothing is proposed.
export function NewPlan({ ids, assessment }: { ids: Ids; assessment: string | null }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(planAction, {});
  const id = useId();
  const [live, setLive] = useState<string | null>(null);
  const [own, setOwn] = useState<{ title?: string; condition?: string }>({});
  const [seen, setSeen] = useState(s.n ?? 0);
  if ((s.n ?? 0) !== seen) { setSeen(s.n ?? 0); if (s.ok) setOwn({}); }
  const soap = soapFormId(ids.exam);
  useEffect(() => {
    const form = document.getElementById(soap);
    const read = (e: Event) => { const t = e.target as HTMLTextAreaElement; if (t.name === "assessment") setLive(t.value); };
    form?.addEventListener("input", read);
    return () => form?.removeEventListener("input", read);
  }, [soap]);
  const condition = own.condition ?? s.values?.condition ?? (assessment === null ? "" : conditionFrom(live ?? assessment));
  const title = own.title ?? s.values?.title ?? planTitle(condition);
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Rencana baru" className="grid min-w-0 gap-3 border-t border-border pt-4">
      <h3 className="m-0 text-sm font-semibold text-foreground">Rencana baru</h3>
      <Hidden {...ids} /><Key />
      <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-c`} className={FIELD_LABEL}>Kondisi</label>
        <input id={`${id}-c`} name="condition" required minLength={3} maxLength={200} value={condition} onChange={(e) => setOwn((x) => ({ ...x, condition: e.target.value }))} placeholder="Contoh: Jerawat inflamasi sedang" className={input} /></div>
      <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-t`} className={FIELD_LABEL}>Nama rencana</label>
        <input id={`${id}-t`} name="title" required minLength={3} maxLength={160} value={title} onChange={(e) => setOwn((x) => ({ ...x, title: e.target.value }))} className={input} placeholder="Contoh: Program Jerawat" /></div>
      {assessment !== null && own.condition === undefined && s.values?.condition === undefined && condition && <p className={hintCls}>Diusulkan dari Asesmen. Ubah bila perlu.</p>}
      <FormNotice answer={s} />
      <Button type="submit" variant="outline" className="justify-self-start" aria-disabled={pending}>Buat Rencana</Button>
    </form>
  );
}

export function PlanCard({ ids, plan, catalog, editable, consent, extra, goals, sessions = [] }: {
  ids: Ids; plan: Plan; catalog: CatalogOption[]; editable: boolean; consent?: { tone: StatusTone; label: string }; extra?: PlanExtra; goals?: Goals | null; /** Jadwal sesi, for the doctor */ sessions?: PlanSession[];
}) {
  const total = plan.items.reduce((a, i) => a + (i.refused || i.held ? 0 : i.line_total ?? 0), 0); // what the patient refuses is not sold
  // A plan goes on over several visits: beside its total, what the patient still has to pay of it.
  const rest = plan.items.reduce((a, i) => a + (i.refused || i.held ? 0 : Math.round(((i.line_total ?? 0) * restOf(i)) / i.qty)), 0);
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
          <p className="m-0 text-xs font-medium text-muted-foreground">{`Tahap ${st}${extra && stageDay(extra, st) ? `, mulai ${longDay(stageDay(extra, st)!)}` : ""}`}</p>
          <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
            {plan.items.filter((i) => i.stage === st).map((i) => (
              <li key={i.id} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border py-1">
                <span className="min-w-0 grow basis-[12rem] [overflow-wrap:anywhere]">{i.name} × {i.qty}{i.dose_micro != null ? ` · ${formatDose(i.dose_micro)} ${UNIT_LABEL[i.dose_unit!]}` : ""}{i.note ? ` · ${i.note}` : ""}
                  {stateText(i) && <span className={`block first-letter:uppercase ${hintCls}`}>{stateText(i)}</span>}</span>
                {i.refused && <StatusBadge tone="neutral">Ditolak pasien</StatusBadge>}
                {i.held && <StatusBadge tone="danger">Ditahan dokter</StatusBadge>}
                {i.rx && <StatusBadge tone="warning">Perlu resep dokter</StatusBadge>}
                {i.off && restOf(i) > 0 && <StatusBadge tone="warning">{OFF_LABEL[i.off]}</StatusBadge>}
                {i.line_total != null && <span className="whitespace-nowrap tabular-nums">{rupiah(i.line_total)}</span>}
                {editable && !given(i) && <RemoveItem ids={ids} item={i.id} name={i.name} />}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {plan.items.some((i) => i.line_total != null) && <p className="m-0 flex max-w-[35em] justify-between font-semibold"><span>Perkiraan total</span><span className="tabular-nums">{rupiah(total)}</span></p>}
      {rest > 0 && rest < total && <p className="m-0 flex max-w-[35em] justify-between text-sm"><span>Belum dipilih pasien</span><span className="tabular-nums">{rupiah(rest)}</span></p>}
      {plan.items.some((i) => i.line_total != null) && <p className={hintCls}>Harga cabang hari ini. Harga dikunci saat tagihan dibuat.</p>}
      {extra?.expected_result && <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Hasil yang masuk akal: ${extra.expected_result}`}</p>}
      {extra && tooClose({ ...plan, extra }, goals).map((x) => <p key={x} className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{x}</p>)}
      <PlanTimeline sessions={sessions} />
      {editable && extra && plan.items.length > 0 && <DetailsForm ids={ids} plan={plan} stages={stages} extra={extra} />}
      {editable && <AddItem ids={ids} plan={plan.id} catalog={catalog} next={(stages.at(-1) ?? 1)} />}
      {editable && <ClosePlan ids={ids} plan={plan.id} title={plan.title} />}
    </section>
  );
}
const timingFormId = (exam: string) => `waktu-${exam}-`;
function DetailsForm({ ids, plan, stages, extra }: { ids: Ids; plan: Plan; stages: number[]; extra: PlanExtra }) {
  const [s, act] = useActionState<ExamState, FormData>(planDetailsAction, {});
  const formId = `${timingFormId(ids.exam)}${plan.id}`;
  const ref = useRef<HTMLFormElement>(null);
  useTrackUnsaved(formId, ref, s); // the signature locks the plan: it waits until the typed times are stored
  const typed = (k: string, now: string) => (s.error ? s.values?.[k] : undefined) ?? now;
  const courses = plan.items.filter((i) => i.once && !i.refused && !given(i)); // more than one visit
  const timed = Object.keys(extra.stage_weeks ?? {}).length > 0 || Object.keys(extra.session_days ?? {}).length > 0;
  // The day a typed week falls on, so the doctor plans in dates without counting.
  const [weeks, setWeeks] = useState<Record<number, string>>({});
  return (
    <Disclosure summary={timed ? "Ubah waktu perawatan" : "Atur waktu perawatan"} open={!timed}>
      <form ref={ref} id={formId} action={act} key={`d${s.n ?? 0}`} aria-label="Waktu perawatan" className="grid min-w-0 gap-3 pt-2">
        <Hidden {...ids} /><Key /><input type="hidden" name="plan" value={plan.id} />
        {stages.map((x) => {
          const now = typed(`week_${x}`, String(extra.stage_weeks?.[x] ?? "")), week = weeks[x] ?? now;
          const day = /^\d{1,3}$/.test(week) && Number(week) <= 156 ? shortDay(plusDays(extra.from, 7 * Number(week))) : null;
          return (
            <Field key={x} label={`Tahap ${x} mulai minggu ke`} optional help={day ? `Mulai ${day}` : undefined}>
              {(c) => <FormInput {...c} lock="digits" maxLength={3} name={`week_${x}`} defaultValue={now} onChange={(e) => setWeeks((w) => ({ ...w, [x]: e.target.value }))} placeholder={x === 1 ? "Contoh: 0 untuk hari ini" : "Contoh: 4"} />}
            </Field>
          );
        })}
        {courses.map((i) => {
          const least = extra.min_days?.[i.id];
          return (
            <Field key={i.id} label={`Jarak sesi ${i.name} (hari)`} optional help={least ? `${i.qty} sesi. Jarak dari klinik paling singkat ${least} hari.` : `${i.qty} sesi. Klinik belum menetapkan jaraknya.`}>
              {(c) => <FormInput {...c} lock="digits" maxLength={3} name={`days_${i.id}`} defaultValue={typed(`days_${i.id}`, String(extra.session_days?.[i.id] ?? ""))} placeholder={least ? `Contoh: ${least}` : "Contoh: 28"} />}
            </Field>
          );
        })}
        <Field label="Hasil yang masuk akal" optional help="Tampil di profil pasien untuk dokter dan BC.">{(c) => <textarea {...c} name="expected_result" rows={2} maxLength={500} defaultValue={typed("expected_result", extra.expected_result ?? "")} placeholder="Contoh: Bekas jerawat lebih samar setelah 3 sesi, tidak hilang seluruhnya" className={FIELD_TEXTAREA} />}</Field>
        <p className={hintCls}>{`Minggu dihitung dari ${longDay(extra.from)}, hari rencana dibuat. Setelah ditandatangani, rencana ini tampil di Belum Dijadwalkan supaya front office membuat janjinya.`}</p>
        <FormNotice answer={s} />
        <SubmitButton variant="outline">Simpan Waktu</SubmitButton>
      </form>
    </Disclosure>
  );
}
// From the map to the plan: what the treatment points add up to, per product and unit, as one item of a plan. The dose is the one the doctor put on the
// points, never a proposal; the doctor names the plan and the stage and presses the button.
export function PointsToPlan({ ids, marks, plans, catalog }: { ids: Ids; marks: Mark[]; plans: Plan[]; catalog: CatalogOption[] }) {
  const totals = pointTotals(marks.flatMap((m) => (m.layer === "tindakan" && m.dose_micro != null
    ? [{ template: m.template, x: m.x, y: m.y, label: m.label, dose_micro: m.dose_micro, dose_unit: m.dose_unit!, item_id: m.catalog_version_id ?? undefined, name: catalog.find((c) => c.versionId === m.catalog_version_id)?.name }] : [])));
  if (totals.length === 0) return null;
  return (
    <section aria-label="Dari peta ke rencana" className="grid min-w-0 gap-2 border-t border-border pt-4">
      <h3 className="m-0 text-sm font-semibold">Dari peta ke rencana</h3>
      {plans.length === 0 && <p className={hintCls}>Buat rencana dulu di bagian Rencana Perawatan, lalu dosis dari peta bisa dimasukkan ke sana.</p>}
      {totals.map((t) => {
        const can = catalog.some((c) => c.versionId === t.item_id && c.kind !== "material" && !c.off);
        const has = plans.flatMap((p) => p.items.filter((i) => !i.refused && i.version_id === t.item_id && i.dose_unit === t.unit).map((i) => ({ plan: p.title, micro: i.dose_micro })));
        const other = has.find((h) => h.micro !== t.micro);
        const text = `${t.name ?? "Tanpa nama produk"}, ${doseText(t.micro, t.unit)} di ${t.points} titik`;
        return (
          <div key={`${t.item_id}:${t.unit}`} className="grid min-w-0 gap-1 rounded-lg border border-border p-3">
            <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{text}</p>
            {has.length > 0 && <p className={other ? "m-0 text-sm text-warning" : hintCls}>{other ? `Dosis di ${other.plan} ${doseText(other.micro!, t.unit)}, berbeda dengan peta. Hapus itemnya dari rencana, lalu masukkan lagi.` : `Sudah ada di ${has[0].plan}.`}</p>}
            {plans.length > 0 && !has.length && <AddItem ids={ids} plans={plans} catalog={catalog} next={1} summary="Masukkan ke rencana" start={{ version: can ? t.item_id : undefined, dose: formatDose(t.micro), unit: t.unit }} />}
          </div>
        );
      })}
    </section>
  );
}
function AddItem({ ids, plan, plans = [], catalog, next, summary = "Tambah item", start }: {
  ids: Ids; plan?: string; /** to choose from, when `plan` is not given */ plans?: Plan[]; catalog: CatalogOption[]; next: number; summary?: string; start?: { version?: string; dose: string; unit: string };
}) {
  const [s, act, pending] = useActionState<ExamState, FormData>(itemAction, {});
  const id = useId();
  // The unit is chosen, never proposed: "4 ml" of a toxin is another dose than "4 unit". Only a toxin has one unit it is always counted in.
  const [picked, setPicked] = useState<{ n?: number; version: string }>({ version: "" });
  const version = picked.n === s.n && picked.version ? picked.version : s.values?.version ?? start?.version ?? "";
  // The dose from the map follows the map: what the doctor typed stands only for the total it was typed over, never for a later one.
  const [dose, setDose] = useState<{ over?: string; text: string } | null>(null);
  const [seen, setSeen] = useState(s.n ?? 0);
  if ((s.n ?? 0) !== seen) { setSeen(s.n ?? 0); if (s.ok) setDose(null); }
  const of = catalog.find((c) => c.versionId === version);
  const toxin = !!of && isToxin(of);
  return (
    <Disclosure summary={summary}>
      <form action={act} key={`i${s.n ?? 0}`} aria-label="Tambah item rencana" className="grid min-w-0 gap-3 pt-2">
        <Hidden {...ids} /><Key />{plan || plans.length === 1 ? <input type="hidden" name="plan" value={plan ?? plans[0].id} /> : (
          <Field label="Rencana">{(c) => <FormSelect {...c} name="plan" required defaultValue={s.values?.plan ?? ""}><option value="" disabled>Pilih rencana</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</FormSelect>}</Field>
        )}
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-v`} className={FIELD_LABEL}>Item katalog</label>
          <FormCombobox id={`${id}-v`} name="version" required defaultValue={s.values?.version ?? start?.version ?? ""} onValueChange={(v) => setPicked({ n: s.n, version: v })} searchPlaceholder="Cari produk atau layanan…">
            <option value="" disabled>Pilih layanan, produk atau paket</option>
            {catalog.filter((c) => c.kind !== "material" && !c.off).map((c) => <option key={c.versionId} value={c.versionId}>{c.name}</option>)}
          </FormCombobox>
          {catalog.some((c) => c.kind !== "material" && c.off) && <p className={hintCls}>{OFF_HINT}</p>}</div>
        <div className="grid min-w-0 grid-cols-2 gap-2 items-start">
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-s`} className={FIELD_LABEL}>Tahap</label>
            <FormInput id={`${id}-s`} lock="digits" maxLength={2} name="stage" required pattern="\d{1,2}" defaultValue={s.values?.stage ?? next} placeholder="1" /></div>
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-q`} className={FIELD_LABEL}>Jumlah</label>
            <FormInput id={`${id}-q`} lock="digits" maxLength={4} name="qty" required pattern="\d{1,4}" defaultValue={s.values?.qty ?? 1} placeholder="1" aria-describedby={`${id}-qh`} />
            <p id={`${id}-qh`} className={hintCls}>Layanan: jumlah kali seluruhnya, dikerjakan 1 kali per kunjungan. Filler, botox dan benang tanpa dosis: jumlah untuk satu kunjungan.</p></div>
        </div>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_9rem] gap-2">
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-d`} className={FIELD_LABEL}>Dosis (opsional)</label>
            <FormInput id={`${id}-d`} lock="none" inputMode="decimal" name="dose" value={dose && dose.over === start?.dose ? dose.text : start?.dose ?? ""} onChange={(e) => setDose({ over: start?.dose, text: e.target.value })} placeholder="Contoh: 0,5" /></div>
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-u`} className={FIELD_LABEL}>Satuan</label>
            <FormSelect id={`${id}-u`} name="dose_unit" key={toxin ? "toxin" : "other"} defaultValue={(s.values?.dose_unit ?? start?.unit) || (toxin ? "unit" : "")}>
              <option value="">Pilih satuan</option>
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
          <Button type="submit" name="state" value="completed" variant="ghost" aria-disabled={pending}>Selesaikan Rencana</Button>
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
export function SendToKasir({ ctx, visit, plans, more }: { ctx: RenderedContext; visit: string; plans: Plan[]; /** Tambah Pilihan (0615) */ more?: true }) {
  const [s, act] = useActionState<RxState, FormData>(sendToKasirAction, {});
  const rows = openFirst(plans.flatMap((p) => p.items.map((i) => ({ plan: p.title, of: p.items, ...i }))));
  return (
    <form action={act} key={`k${s.n ?? 0}`} aria-label={more ? "Tambah pilihan pasien" : "Kirim pilihan pasien ke Kasir"} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />{more && <input type="hidden" name="more" value="1" />}
      <PaidBefore plans={plans} />
      <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
        {rows.map((r) => (
          <ChoiceRow key={r.id} item={r} plan={r.plan} values={s.values} ticked={!more && tickedAtFirst(r, r.of)}
            note={`${r.unit_price != null ? ` · ${rupiah(r.unit_price)} / satuan` : ""}${r.refused ? " · ditolak pasien" : r.held ? " · ditahan dokter" : r.rx ? " · obat ini lewat resep, tulis di bagian Resep" : r.kind === "package" ? " · paket dibeli di Kasir" : ""}`} />
        ))}
      </ul>
      <FormNotice answer={s} />
      <SubmitButton className="justify-self-end max-md:w-full" variant={more ? "outline" : "default"} pendingLabel="Mengirim…">{more ? "Tambahkan & Kirim ke Kasir" : "Konfirmasi & Kirim ke Kasir"}</SubmitButton>
    </form>
  );
}
