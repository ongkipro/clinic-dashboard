"use client";
// Pemeriksaan forms (UX-8, PR-10; T-052). Every write form posts its rendered context (HYG-009 B2-1) and fresh
// idempotency keys (remounted after every answer: n). The face map: an in-house SVG per template (no third-party
// art); a tap places the point in integer permille of the drawing; the same form has numeric X/Y fields as the
// keyboard path, and the points are listed in a table.
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { Mark, Plan, SheetFact } from "../../../modules/clinical/exam/exam";
import type { RenderedContext } from "../../../modules/org/context/context";
import { ConfirmSubmit } from "../kasir/confirm";
import {
  addendumAction, closePlanAction, correctAction, type ExamState, itemAction, markAction, openAction, planAction, removeItemAction, removeMarkAction, type RxState, saveAction,
  sendToKasirAction, signAction, verifyAction,
} from "./actions";
import type { CatalogOption } from "./data";
import {
  formatDose, formatVital, ICD10, ICD10_LIST_PATTERN, ICD10_MAX, LAYER_LABEL, MAP_LABEL, rupiah, SECTION_LABEL, TEMPLATE_FIELDS, TEMPLATE_LABEL, UNIT_LABEL, VITALS,
} from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { StatusBadge, type StatusTone } from "../../../components/ui/status-badge";
import { useTrackUnsaved, useUnsaved, useUnsavedRefusal } from "../../../components/ui/unsaved";
import { formatQtyId } from "../../../modules/import/sheet";

const input = FIELD_INPUT;
const hintCls = "m-0 text-xs text-muted-foreground";
type Ids = { ctx: RenderedContext; visit: string; exam: string };

function Notice({ s }: { s: ExamState }) {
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
function Hidden({ ctx, visit, exam }: Ids) {
  return (<><ContextFields ctx={ctx} /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="exam" value={exam} /></>);
}

export function OpenExam({ ctx, visit, label }: { ctx: RenderedContext; visit: string; label: string }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(openAction, {});
  return (
    <form action={act} key={`o${s.n ?? 0}`} aria-label={`Mulai pemeriksaan ${label}`} className="grid gap-1">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
      <Button type="submit" size="lg" aria-disabled={pending} className="w-auto justify-self-start max-md:w-full">{pending ? "Membuka…" : "Mulai Pemeriksaan"}</Button>
      <Notice s={s} />
    </form>
  );
}

// ── Intake verification (CLIN-004): Benar / Koreksi per fact ────────────────────────────────────────
export function VerifyFact({ ids, fact, label }: { ids: Ids; fact: SheetFact; label: string }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(verifyAction, {});
  const [fixing, setFixing] = useState(false);
  const id = useId();
  return (
    <form action={act} key={`v${s.n ?? 0}`} aria-label={`Verifikasi ${label}`} className="grid min-w-0 gap-2">
      <Hidden {...ids} /><Key /><input type="hidden" name="fact" value={fact.id} />
      {!fixing ? (
        <div className="flex min-w-0 flex-wrap gap-2">
          <Button type="submit" name="decision" value="confirmed" variant="secondary" aria-disabled={pending}>Benar</Button>
          <Button type="button" variant="plain" onClick={() => setFixing(true)}>Koreksi</Button>
          {fact.kind === "allergy" && <Button type="submit" name="clear" value="1" variant="plain" aria-disabled={pending}>Tidak ada alergi</Button>}
        </div>
      ) : (
        <div className="grid min-w-0 gap-2">
          <label htmlFor={`${id}-v`} className="font-semibold">Koreksi {label.toLowerCase()}</label>
          <input id={`${id}-v`} name="value" maxLength={500} defaultValue={fact.verification?.corrected_value ?? fact.value} placeholder={`Tulis koreksi ${label.toLowerCase()}`} className={input} />
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="submit" name="decision" value="corrected" variant="secondary" aria-disabled={pending}>Simpan Koreksi</Button>
            <Button type="button" variant="plain" onClick={() => setFixing(false)}>Batal</Button>
          </div>
        </div>
      )}
      <Notice s={s} />
    </form>
  );
}

// ── SOAP with a template picker, vitals and ICD-10 ────────────────────────────────────────────────
type Exam = { subjective: string | null; objective: string | null; assessment: string | null; plan_note: string | null; template_key: string | null;
  template_values: Record<string, string>; vitals: Record<string, number>; icd10_codes: string[] };
// `correct`: the same fields over the signed record's current version, with a reason (D-03, PR-13).
// The draft form's id (soapFormId) lets Tanda Tangani wait for its unsaved edits and offer its Simpan (HYG-AUDIT-86).
export const soapFormId = (exam: string) => `soap-${exam}`;
export function SoapForm({ ids, exam, correct = false }: { ids: Ids; exam: Exam; correct?: boolean }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(correct ? correctAction : saveAction, {});
  const [tpl, setTpl] = useState(exam.template_key ?? "");
  const id = useId();
  const formId = correct ? `${soapFormId(ids.exam)}-koreksi` : soapFormId(ids.exam);
  const ref = useRef<HTMLFormElement>(null);
  useTrackUnsaved(formId, ref, s);
  // After a refusal the fields default to what was typed (actions.ts keepSoap), so React's reset keeps them; otherwise the stored exam.
  const typed = s.values;
  // A field the refused post did not carry (another template's fields) keeps its stored value.
  const val = (k: string, stored: string) => (typed && k in typed ? typed[k] : stored);
  return (
    <form ref={ref} id={formId} action={act} aria-label={correct ? "Koreksi rekam medis" : "Pemeriksaan SOAP"} className="grid min-w-0 gap-4">
      <Hidden {...ids} /><Key key={`k${s.n ?? 0}`} />
      <div className="grid min-w-0 content-start gap-1.5">
        <label htmlFor={`${id}-t`} className="font-semibold">Templat pemeriksaan</label>
        <FormSelect id={`${id}-t`} name="template_key" value={tpl} onChange={(e) => setTpl(e.target.value)}>
          <option value="">Tanpa templat</option>
          {Object.entries(TEMPLATE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </FormSelect>
      </div>
      {tpl && (
        <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
          <legend className="mb-1 font-semibold">Penilaian {TEMPLATE_LABEL[tpl]}</legend>
          {TEMPLATE_FIELDS[tpl].map((f) => (
            <div key={f.key} className="grid min-w-0 content-start gap-1">
              <label htmlFor={`${id}-${f.key}`}>{f.label}</label>
              {f.options ? (
                <FormSelect id={`${id}-${f.key}`} name={`tv_${f.key}`} defaultValue={val(`tv_${f.key}`, exam.template_key === tpl ? exam.template_values[f.key] ?? "" : "")}>
                  <option value="">—</option>
                  {f.options.map((o) => <option key={o} value={o}>{o.replace("_", " ")}</option>)}
                </FormSelect>
              ) : (
                <FormInput id={`${id}-${f.key}`} lock="digits" maxLength={3} name={`tv_${f.key}`} pattern="\d{1,3}" defaultValue={val(`tv_${f.key}`, exam.template_key === tpl ? exam.template_values[f.key] ?? "" : "")} placeholder="0" />
              )}
            </div>
          ))}
        </fieldset>
      )}
      {(Object.keys(SECTION_LABEL) as (keyof typeof SECTION_LABEL)[]).map((k) => (
        <div key={k} className="grid min-w-0 content-start gap-1.5">
          <label htmlFor={`${id}-${k}`} className="font-semibold">{SECTION_LABEL[k]}</label>
          <textarea id={`${id}-${k}`} name={k} rows={3} maxLength={4000} defaultValue={val(k, exam[k] ?? "")} placeholder={`Tulis ${SECTION_LABEL[k].toLowerCase()}`} className={`${input} py-3`} />
        </div>
      ))}
      <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
        <legend className="mb-1 font-semibold">Tanda vital</legend>
        {VITALS.map((v) => (
          <div key={v.key} className="grid min-w-0 content-start gap-1">
            <label htmlFor={`${id}-${v.key}`}>{v.label} <span className={hintCls}>({v.unit})</span></label>
            {/* Temperature is typed in °C with one decimal ("36,5"); stored as tenths (suhu_c10). */}
            {v.key === "suhu_c10"
              ? <FormInput id={`${id}-${v.key}`} lock="decimal" maxLength={4} name={`vital_${v.key}`} inputMode="decimal" defaultValue={val(`vital_${v.key}`, exam.vitals[v.key] != null ? formatVital(v.key, exam.vitals[v.key]) : "")} placeholder="Contoh: 36,5" />
              : <FormInput id={`${id}-${v.key}`} lock="digits" maxLength={4} name={`vital_${v.key}`} pattern="\d{1,4}" defaultValue={val(`vital_${v.key}`, exam.vitals[v.key] != null ? String(exam.vitals[v.key]) : "")} placeholder={`Isi ${v.label.toLowerCase()}`} />}
          </div>
        ))}
      </fieldset>
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="mb-1 font-semibold">Diagnosis (ICD-10)</legend>
        <p className={hintCls}>Pilih dari daftar singkat, atau ketik kode lain di bawah. Paling banyak {ICD10_MAX} kode.</p>
        <div className="flex min-w-0 flex-wrap gap-2">
          {ICD10.map(([c, name]) => (
            <label key={c} className="inline-flex min-h-[var(--target)] max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-sm shadow-xs transition-colors hover:bg-muted/50 has-[:checked]:border-primary has-[:checked]:bg-accent has-[:checked]:text-accent-foreground">
              <input type="checkbox" name="icd" value={c} defaultChecked={typed ? (typed.icd ?? "").split(",").includes(c) : exam.icd10_codes.includes(c)} className="size-4 shrink-0 accent-primary" />
              <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-semibold">{c}</span> {name}</span>
            </label>
          ))}
        </div>
        <div className="grid min-w-0 content-start gap-1.5">
          <label htmlFor={`${id}-icd-lain`} className="font-semibold">Kode ICD-10 lain</label>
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
          <label htmlFor={`${id}-reason`} className="font-semibold">Alasan koreksi</label>
          <textarea id={`${id}-reason`} name="reason" rows={2} required minLength={3} maxLength={500} defaultValue={typed?.reason} placeholder="Tulis alasan koreksi" className={`${input} py-3`} />
        </div>
      )}
      {correct && <TotpField id={id} hint={CORRECT_TOTP_HINT} />}
      <Notice s={s} />
      <Button type="submit" aria-disabled={pending} className="justify-self-start">{pending ? "Menyimpan…" : correct ? "Simpan Koreksi" : "Simpan Pemeriksaan"}</Button>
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
      <label htmlFor={`${id}-otp`} className="font-semibold">Kode autentikator</label>
      <FormInput id={`${id}-otp`} name="totp_code" lock="digits" maxLength={6} pattern="[0-9]{6}" autoComplete="one-time-code"
        placeholder="6 digit" aria-describedby={`${id}-h`} className="max-w-[12rem] tabular-nums tracking-[0.2em]" />
      <p id={`${id}-h`} className={hintCls}>{hint}</p>
    </div>
  );
}
export const CORRECT_TOTP_HINT = "Koreksi memakai kode autentikator seperti tanda tangan; boleh kosong bila Anda memverifikasi dalam 5 menit terakhir.";
// `editor`: the form whose stored text is signed (HYG-AUDIT-86). While it shows unsaved edits the sign waits (aria-disabled, the
// submit cancelled) and names why, with that form's own Simpan button beside it (`form=` submits the editor, not this form).
// `ask`: asked once before signing (ConfirmSubmit), e.g. a visit without plan items, since signing locks the plan.
export function StepUpSign({ action, label, hint, children, editor, ask }: {
  action: (p: SignState, f: FormData) => Promise<SignState>; label: string; hint: string; children: React.ReactNode;
  editor?: { form: string; save: string }; ask?: string;
}) {
  const [s, act, pending] = useActionState<SignState, FormData>(action, {});
  const id = useId();
  const waiting = useUnsaved(editor?.form ?? "") && !!editor;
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
    <form ref={box} action={act} key={`t${s.n ?? 0}`} aria-label={label} className="grid min-w-0 gap-2" onSubmit={(e) => { if (waiting) e.preventDefault(); }}>
      {children}<Key />
      {waiting && editor && (
        <div className="grid min-w-0 gap-2 rounded-lg border border-warning/30 bg-warning-soft/60 p-3"
          onFocus={() => { focusInHold.current = true; }} onBlur={() => { focusInHold.current = false; }}>
          <p id={`${id}-u`} className="m-0 font-medium text-foreground">Ada perubahan yang belum disimpan. Yang ditandatangani adalah isi yang tersimpan, jadi simpan dulu.</p>
          {/* The editor's own refusal sits by its form, often off screen: it is repeated here, where the doctor is. */}
          {refusal && <p id={`${id}-r`} className="m-0 text-sm text-destructive">{refusal}</p>}
          <Button type="submit" form={editor.form} variant="secondary" className="justify-self-start">{editor.save}</Button>
        </div>
      )}
      <TotpField id={id} hint={hint} />
      <Notice s={s} />
      {ask && !waiting
        ? <ConfirmSubmit label="Tanda Tangani" ask={ask} pending={pending} variant="default" />
        : <Button type="submit" size="lg" aria-disabled={pending || waiting} aria-describedby={waiting ? (refusal ? `${id}-u ${id}-r` : `${id}-u`) : undefined}
            className="justify-self-start max-md:w-full">{pending ? "Menandatangani…" : "Tanda Tangani"}</Button>}
    </form>
  );
}
export function SignExam({ ids, items }: { ids: Ids; items: number }) {
  return (
    <StepUpSign action={signAction} label="Tanda tangani pemeriksaan" editor={{ form: soapFormId(ids.exam), save: "Simpan Pemeriksaan" }}
      ask={items === 0 ? "Belum ada item rencana perawatan. Setelah ditandatangani, rencana tidak dapat ditambah lagi di lembar ini. Tetap tanda tangani?" : undefined}
      hint="Dari aplikasi autentikator di ponsel Anda; boleh kosong bila Anda memverifikasi dalam 5 menit terakhir. Setelah ditandatangani, pemeriksaan dan rencana perawatan terkunci: koreksi dalam 2×24 jam, setelah itu hanya adendum.">
      <Hidden {...ids} />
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
        <label htmlFor={`${id}-body`} className="font-semibold">Isi adendum</label>
        <textarea id={`${id}-body`} name="body" rows={4} required minLength={3} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)}
          placeholder="Tulis catatan tambahan atau klarifikasi atas rekam medis ini" className={`${input} py-3`} />
      </div>
      <div className="grid min-w-0 content-start gap-1.5">
        <label htmlFor={`${id}-reason`} className="font-semibold">Alasan adendum</label>
        <input id={`${id}-reason`} name="reason" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="Contoh: kode diagnosis perlu diperjelas" className={input} />
      </div>
      <TotpField id={id} hint="Adendum ditandatangani dengan kode autentikator seperti rekam medis; boleh kosong bila Anda memverifikasi dalam 5 menit terakhir." />
      <Notice s={s} />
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
  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 content-start gap-1"><span id={`${id}-tp`} className="text-sm font-medium text-foreground">Templat peta</span>
        <FormSegmented value={tpl} onValueChange={(v) => { setTpl(v); setPt(null); }} aria-labelledby={`${id}-tp`}
          options={Object.entries(MAP_LABEL).map(([k, v]) => ({ value: k, label: v }))} /></div>
      {/* Option values are prefixed so they never collide with the add-point form's layer values on the page. */}
      <div className="grid min-w-0 content-start gap-1"><span id={`${id}-vw`} className="text-sm font-medium text-foreground">Tampilkan lapisan</span>
        <FormSegmented value={view === "semua" ? "semua" : `lihat-${view}`} aria-labelledby={`${id}-vw`}
          onValueChange={(v) => { const next = v.replace(/^lihat-/, ""); setView(next); if (next !== "semua") setLayer(next); }}
          options={[{ value: "semua", label: "Semua" }, ...Object.entries(LAYER_LABEL).map(([k, v]) => ({ value: `lihat-${k}`, label: v }))]} /></div>
      <div className="grid min-w-0 gap-4">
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
            <div className="overflow-x-auto rounded-lg border border-border bg-card">
              <table className="w-full min-w-0 border-collapse text-left text-sm">
                <caption className="sr-only">Titik pada {MAP_LABEL[tpl]}</caption>
                <thead><tr className="h-10 border-b border-border bg-muted/45 text-xs font-semibold text-muted-foreground"><th className="px-3 py-2 font-semibold">No</th><th className="px-3 py-2 font-semibold">Lapisan</th><th className="px-3 py-2 font-semibold">Keterangan</th><th className="px-3 py-2 font-semibold">Dosis</th>{editable && <th className="px-3 py-2"><span className="sr-only">Aksi</span></th>}</tr></thead>
                <tbody>
                  {shown.map((m) => (
                    <tr key={m.id} className="border-b border-border align-middle transition-colors hover:bg-muted/35 last:border-b-0">
                      <td className="px-3 py-2 tabular-nums">{m.n}</td>
                      <td className="px-3 py-2">{LAYER_LABEL[m.layer]}</td>
                      <td className="px-3 py-2 [overflow-wrap:anywhere]">{m.label}{m.catalog_version_id ? ` · ${catalog.find((c) => c.versionId === m.catalog_version_id)?.name ?? "Produk"}` : ""}</td>
                      <td className="px-3 py-2 whitespace-nowrap tabular-nums">{m.dose_micro != null ? `${formatDose(m.dose_micro)} ${UNIT_LABEL[m.dose_unit!]}` : "—"}</td>
                      {editable && <td className="px-3 py-2"><RemoveMark ids={ids} mark={m.id} n={m.n} /></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className={hintCls}>{view === "semua" ? `Belum ada titik pada ${MAP_LABEL[tpl].toLowerCase()}.` : `Belum ada titik lapisan ${LAYER_LABEL[view].toLowerCase()} pada ${MAP_LABEL[tpl].toLowerCase()}.`}</p>}
          {editable && (
            <form action={act} key={`m${s.n ?? 0}`} aria-label="Tambah titik" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-3 shadow-xs">
              <Hidden {...ids} /><Key /><input type="hidden" name="template" value={tpl} />
              <p className={hintCls}>Ketuk gambar untuk memilih titik, atau isi posisi X/Y (0–1000).</p>
              <div className="grid min-w-0 grid-cols-2 gap-2 items-start">
                <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-x`}>Posisi X</label>
                  <FormInput id={`${id}-x`} lock="digits" maxLength={4} name="x" required pattern="\d{1,4}" value={pt?.x ?? ""} onChange={(e) => setPt({ x: Number(e.target.value) || 0, y: pt?.y ?? 0 })} placeholder="0–1000" /></div>
                <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-y`}>Posisi Y</label>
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
              <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-k`}>Keterangan titik</label>
                <input id={`${id}-k`} name="label" required maxLength={120} defaultValue={s.values?.label} placeholder="Contoh: Komedo area pipi kanan" className={input} /></div>
              {layer === "tindakan" && (
                <>
                  <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-p`}>Produk / layanan (opsional)</label>
                    <FormCombobox id={`${id}-p`} name="version" defaultValue={s.values?.version ?? ""} searchPlaceholder="Cari produk atau layanan…">
                      <option value="">—</option>
                      {catalog.filter((c) => c.kind !== "package").map((c) => <option key={c.versionId} value={c.versionId}>{c.name}</option>)}
                    </FormCombobox></div>
                  <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_120px] gap-2">
                    <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-d`}>Dosis titik</label>
                      <FormInput id={`${id}-d`} lock="none" inputMode="decimal" name="dose" required defaultValue={s.values?.dose} placeholder="mis. 4 atau 0,5" /></div>
                    <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-u`}>Satuan</label>
                      <FormSelect id={`${id}-u`} name="dose_unit" defaultValue={s.values?.dose_unit || "unit"}>
                        {Object.entries(UNIT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </FormSelect></div>
                  </div>
                </>
              )}
              <Notice s={s} />
              <Button type="submit" variant="secondary" aria-disabled={pending}>Tambah Titik</Button>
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
      <Button type="submit" variant="plain" aria-disabled={pending} aria-label={`Hapus titik ${n}`}>Hapus</Button>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)]">{s.error}</p>}
    </form>
  );
}

// ── Care plans (CLIN-012): several in parallel; items by stage; live prices ───────────────────────────
export function NewPlan({ ids }: { ids: Ids }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(planAction, {});
  const id = useId();
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Rencana baru" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-3 shadow-xs">
      <Hidden {...ids} /><Key />
      <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-t`} className="font-semibold">Nama rencana</label>
        <input id={`${id}-t`} name="title" required minLength={3} maxLength={160} className={input} placeholder="mis. Program Jerawat" /></div>
      <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-c`} className="font-semibold">Kondisi</label>
        <input id={`${id}-c`} name="condition" required minLength={3} maxLength={200} placeholder="Contoh: Jerawat inflamasi sedang" className={input} /></div>
      <Notice s={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending}>Buat Rencana</Button>
    </form>
  );
}

export function PlanCard({ ids, plan, catalog, editable, consent }: {
  ids: Ids; plan: Plan; catalog: CatalogOption[]; editable: boolean; consent?: { tone: StatusTone; label: string };
}) {
  const total = plan.items.reduce((a, i) => a + (i.line_total ?? 0), 0);
  const stages = [...new Set(plan.items.map((i) => i.stage))].sort((a, b) => a - b);
  return (
    <section aria-label={plan.title} className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <div className="grid min-w-0 gap-0.5">
        <h3 className="m-0 text-base font-semibold [overflow-wrap:anywhere]">{plan.title}</h3>
        {plan.condition && <p className={hintCls}>Kondisi: {plan.condition}</p>}
        {consent && <StatusBadge tone={consent.tone} className="max-w-full items-start justify-self-start whitespace-normal text-left">{`Persetujuan tindakan: ${consent.label}`}</StatusBadge>}
      </div>
      {plan.items.length === 0 ? <p className={hintCls}>Belum ada item.</p> : stages.map((st) => (
        <div key={st} className="grid min-w-0 content-start gap-1">
          <p className="m-0 font-semibold">Tahap {st}</p>
          <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
            {plan.items.filter((i) => i.stage === st).map((i) => (
              <li key={i.id} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--separator)] py-1">
                <span className="min-w-0 grow basis-[12rem] [overflow-wrap:anywhere]">{i.name} × {i.qty}{i.dose_micro != null ? ` · ${formatDose(i.dose_micro)} ${UNIT_LABEL[i.dose_unit!]}` : ""}{i.note ? ` · ${i.note}` : ""}</span>
                <span className="whitespace-nowrap tabular-nums">{rupiah(i.line_total)}</span>
                {editable && <RemoveItem ids={ids} item={i.id} name={i.name} />}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="m-0 flex justify-between font-semibold"><span>Perkiraan total</span><span className="tabular-nums">{rupiah(total)}</span></p>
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
    <details className="min-w-0">
      <summary className="flex min-h-[44px] cursor-pointer items-center text-[var(--tint)]">Tambah item</summary>
      <form action={act} key={`i${s.n ?? 0}`} aria-label="Tambah item rencana" className="grid min-w-0 gap-3 pt-2">
        <Hidden {...ids} /><Key /><input type="hidden" name="plan" value={plan} />
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-v`}>Item katalog</label>
          <FormCombobox id={`${id}-v`} name="version" required defaultValue={s.values?.version ?? ""} searchPlaceholder="Cari produk atau layanan…">
            <option value="" disabled>Pilih layanan, produk atau paket</option>
            {catalog.filter((c) => c.kind !== "material").map((c) => <option key={c.versionId} value={c.versionId}>{c.name}</option>)}
          </FormCombobox></div>
        <div className="grid min-w-0 grid-cols-2 gap-2 items-start">
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-s`}>Tahap</label>
            <FormInput id={`${id}-s`} lock="digits" maxLength={2} name="stage" required pattern="\d{1,2}" defaultValue={s.values?.stage ?? next} placeholder="1" /></div>
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-q`}>Jumlah</label>
            <FormInput id={`${id}-q`} lock="digits" maxLength={4} name="qty" required pattern="\d{1,4}" defaultValue={s.values?.qty ?? 1} placeholder="1" /></div>
        </div>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_120px] gap-2">
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-d`}>Dosis (opsional)</label>
            <FormInput id={`${id}-d`} lock="none" inputMode="decimal" name="dose" defaultValue={s.values?.dose} placeholder="Contoh: 0,5" /></div>
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-u`}>Satuan</label>
            <FormSelect id={`${id}-u`} name="dose_unit" defaultValue={s.values?.dose_unit || "ml"}>
              {Object.entries(UNIT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </FormSelect></div>
        </div>
        <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-n`}>Catatan (opsional)</label>
          <input id={`${id}-n`} name="note" maxLength={500} defaultValue={s.values?.note} placeholder="Tambahkan catatan (opsional)" className={input} /></div>
        <Notice s={s} />
        <Button type="submit" variant="secondary" aria-disabled={pending}>Tambah ke Rencana</Button>
      </form>
    </details>
  );
}
function RemoveItem({ ids, item, name }: { ids: Ids; item: string; name: string }) {
  const [s, act, pending] = useActionState<ExamState, FormData>(removeItemAction, {});
  return (
    <form action={act} key={`x${s.n ?? 0}`}>
      <Hidden {...ids} /><Key /><input type="hidden" name="item" value={item} />
      <Button type="submit" variant="plain" aria-disabled={pending} aria-label={`Hapus ${name} dari rencana`}>Hapus</Button>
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
          <Button type="submit" name="state" value="stopped" variant="destructive" aria-disabled={pending}>{pending ? "Menghentikan…" : "Ya, Hentikan"}</Button>
          <Button type="button" variant="outline" onClick={() => setStopping(false)}>Batal</Button>
        </>
      ) : (
        <>
          <Button type="submit" name="state" value="completed" variant="plain" aria-disabled={pending}>Tandai Selesai</Button>
          <Button type="button" variant="destructive" onClick={() => setStopping(true)}>Hentikan Rencana</Button>
        </>
      )}
      <Notice s={s} />
    </form>
  );
}

// Kirim ke Kasir (HYG-AUDIT-22; 19:87, C-01): the examining doctor of a visit without a BC confirms the plan items
// the patient takes, with their quantity, as the visit's selection. Packages are bought at the Kasir (not selectable).
// The key survives an unknown outcome (the action keeps n and returns the chosen rows), and rotates after an answer.
export function SendToKasir({ ctx, visit, plans }: { ctx: RenderedContext; visit: string; plans: Plan[] }) {
  const [s, act, pending] = useActionState<RxState, FormData>(sendToKasirAction, {});
  const id = useId();
  const v = s.values;
  const rows = plans.flatMap((p) => p.items.map((i) => ({ plan: p.title, ...i })));
  return (
    <form action={act} key={`k${s.n ?? 0}`} aria-label="Kirim pilihan pasien ke Kasir" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
      <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
        {rows.map((r) => {
          const selectable = r.kind === "service" || r.kind === "product";
          return (
            <li key={r.id} className="grid min-w-0 gap-2 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3 sm:grid-cols-[minmax(0,1fr)_8rem] sm:items-center">
              <label className="flex min-h-[44px] min-w-0 items-center gap-2">
                <input type="checkbox" name="item" value={r.id} defaultChecked={v ? v[`item_${r.id}`] === "1" : selectable} disabled={!selectable} className="size-5 shrink-0" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-semibold">{r.name}</span>
                  <span className={`block ${hintCls}`}>{`${r.plan} · tahap ${r.stage}${r.unit_price != null ? ` · ${rupiah(r.unit_price)} / satuan` : ""}${selectable ? "" : " · paket dibeli di Kasir"}`}</span>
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
      <Notice s={s} />
      <Button type="submit" aria-disabled={pending} className="justify-self-start max-md:w-full">{pending ? "Mengirim…" : "Konfirmasi & Kirim ke Kasir"}</Button>
    </form>
  );
}
