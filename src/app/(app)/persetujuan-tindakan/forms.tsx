"use client";
// Persetujuan Tindakan forms (UX-39; T-054). Every write form posts its rendered context (HYG-009 B2-1) and a
// fresh idempotency key (remounted after every answer: n). The signature pad is a canvas of at least 320 × 160
// CSS px (exported at twice that), with Ulangi; one prominent "Tanda Tangani" for the patient or guardian.
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "../../../components/ui/dialog";
import { SubmitButton } from "../../../components/ui/submit-button";
import { type GuardianPaper, guardianText } from "../../../modules/clinical/consent/guardian-text";
import type { RenderedContext } from "../../../modules/org/context/context";
import { captureAction, type ConsentFormState, endRefusalAction, reviewAction, withdrawAction } from "./actions";
import { RELATION_LABEL } from "./labels";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { Key } from "../../../components/ui/form-key";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground";

// The pad: pointer drawing on a canvas that keeps at least 320 × 160 CSS px (wider when room allows). A stroke is exported when it
// ends however it ends (up, cancel, lost capture), and a new stroke withdraws the posted image until it ends (a press mid-stroke
// posts nothing), so the posted image is the ink shown or nothing; while a capture is saving the pad, Ulangi and the signer wait,
// so neither can change under the posted signature (HYG-AUDIT-91 review).
export function SignaturePad({ onChange, disabled = false }: { onChange: (dataUrl: string) => void; disabled?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const stroked = useRef(false);
  const [empty, setEmpty] = useState(true);
  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext("2d")!;
    c.width = 640;
    c.height = 320;
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    // The ink is the label colour token (DESIGN.md `--label`); black when the token is missing.
    ctx.strokeStyle = getComputedStyle(c).getPropertyValue("--label").trim() || "#000000";
  }, []);
  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * e.currentTarget.width, ((e.clientY - r.top) / r.height) * e.currentTarget.height] as const;
  };
  const clear = () => {
    if (disabled) return;
    const c = ref.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    stroked.current = false;
    setEmpty(true);
    onChange("");
  };
  const end = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    drawing.current = false;
    if (stroked.current) onChange(e.currentTarget.toDataURL("image/png"));
  };
  return (
    <div className="grid min-w-0 gap-2">
      <canvas
        ref={ref}
        aria-label="Kotak tanda tangan pasien atau wali"
        role="img"
        className="h-[160px] w-full min-w-[320px] max-w-[640px] touch-none rounded-md border-2 border-dashed border-input bg-background"
        onPointerDown={(e) => { if (disabled) return; onChange(""); drawing.current = true; e.currentTarget.setPointerCapture(e.pointerId); const ctx = e.currentTarget.getContext("2d")!; const [x, y] = at(e); ctx.beginPath(); ctx.moveTo(x, y); }}
        onPointerMove={(e) => { if (!drawing.current || disabled) return; const ctx = e.currentTarget.getContext("2d")!; const [x, y] = at(e); ctx.lineTo(x, y); ctx.stroke(); stroked.current = true; setEmpty(false); }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
      />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button type="button" variant="ghost" onClick={clear} aria-disabled={disabled}>Ulangi</Button>
        <span className={hint}>{empty ? "Belum ada tanda tangan." : "Tanda tangan siap disimpan."}</span>
      </div>
    </div>
  );
}

/** `minor`: a patient under 18 under the new text; the parent or guardian also signs the paragraph shown above the pad (0335). */
type Minor = { patient: string; papers: GuardianPaper[] } | null;
export function CaptureForm({ ctx, visit, plan, hash, guardianRequired, consented, minor = null }: {
  ctx: RenderedContext; visit: string; plan: string; hash: string; guardianRequired: boolean; consented: boolean; minor?: Minor;
}) {
  const [s, act, pending] = useActionState<ConsentFormState, FormData>(captureAction, {});
  // The "consent matches the plan" line is shown under the plan's badge on the page.
  if (consented) return s.ok || s.error ? <FormNotice answer={s} /> : null;
  return <CaptureFields s={s} act={act} pending={pending} ctx={ctx} visit={visit} plan={plan} hash={hash} guardianRequired={guardianRequired} minor={minor} />;
}

function CaptureFields({ s, act, pending, ctx, visit, plan, hash, guardianRequired, minor }: {
  s: ConsentFormState; act: (f: FormData) => void; pending: boolean; ctx: RenderedContext; visit: string; plan: string; hash: string; guardianRequired: boolean; minor: Minor;
}) {
  const [who, setWho] = useState({ name: "", relation: "" });
  const [signer, setSigner] = useState(guardianRequired ? "guardian" : "patient");
  const id = useId();
  const paragraph = signer === "guardian" && minor && who.name.trim().length > 1 && who.relation ? guardianText(who.name, who.relation, minor.patient, minor.papers) : "";
  return (
    // After an unclear answer the form stays as it is: React's reset would put the choice back on Pasien while the guardian's name and signature stay (CW-3).
    <form action={act} key={`c${s.n ?? 0}-${hash}`} onReset={(e) => e.preventDefault()} aria-label="Tanda tangan persetujuan" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key />
      <input type="hidden" name="visit" value={visit} /><input type="hidden" name="plan" value={plan} /><input type="hidden" name="hash" value={hash} />
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="mb-1 text-sm font-medium text-foreground">Yang menandatangani</legend>
        {guardianRequired && <p className={hint}>Pasien di bawah 18 tahun atau bayi: wali yang menandatangani.</p>}
        <div className="flex min-w-0 flex-wrap gap-2">
          {(guardianRequired ? ["guardian"] : ["patient", "guardian"]).map((v) => (
            <label key={v} className="inline-flex min-h-[var(--target)] cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-accent has-[:checked]:border-primary has-[:checked]:bg-tint-select has-[:checked]:text-tint-ink">
              <input type="radio" name="signer" value={v} checked={signer === v} onChange={() => { if (!pending) setSigner(v); }} className="size-4 accent-primary" />
              {v === "patient" ? "Pasien" : "Wali"}
            </label>
          ))}
        </div>
      </fieldset>
      {signer === "guardian" && (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 items-start">
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-g`} className={FIELD_LABEL}>Nama wali</label>
            <FormInput id={`${id}-g`} lock="letters" name="guardian_name" required minLength={2} maxLength={120} defaultValue={who.name} placeholder="Masukkan nama lengkap wali" onChange={(e) => setWho((w) => ({ ...w, name: e.target.value }))} /></div>
          <div className="grid min-w-0 content-start gap-1"><label htmlFor={`${id}-r`} className={FIELD_LABEL}>Hubungan</label>
            <FormSelect id={`${id}-r`} name="guardian_relation" required defaultValue={who.relation} onValueChange={(v) => setWho((w) => ({ ...w, relation: v }))}>
              <option value="" disabled>Pilih hubungan</option>
              {Object.entries(RELATION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </FormSelect></div>
        </div>
      )}
      {signer === "guardian" && minor && (
        <p aria-live="polite" className="m-0 max-w-[72ch] rounded-md border border-border bg-background p-[16px] text-sm [overflow-wrap:anywhere]">{paragraph || "Pernyataan orang tua atau wali tampil di sini setelah nama dan hubungannya diisi. Bacakan sebelum tanda tangan."}</p>
      )}
      <input type="hidden" name="guardian_text" value={paragraph} />
      <SignAndSubmit key={signer === "guardian" ? `${signer}-${who.name}-${who.relation}-${paragraph}` : signer} s={s} pending={pending} />
    </form>
  );
}

// The signature is state of a child of the keyed form, so it clears with the pad after every answer: a refusal never leaves a
// signature posted that the pad no longer shows, and Tanda Tangani waits for a new one (HYG-AUDIT-91, BTN-01). The form's key also
// carries the text hash (a re-render that changes the consent text clears the pad drawn over the old text), and this child is keyed
// by the signer and the guardian's paragraph (switching Pasien/Wali, or another name or relation, clears the pad: a signature belongs to what was shown when it was drawn).
function SignAndSubmit({ s, pending }: { s: ConsentFormState; pending: boolean }) {
  const [sig, setSig] = useState("");
  return (
    <>
      <input type="hidden" name="signature" value={sig} />
      <SignaturePad onChange={setSig} disabled={pending} />
      {/* A saved signature is answered by CaptureForm; here it would claim a consent that has been withdrawn since. */}
      {s.error && <FormNotice answer={s} />}
      <SubmitButton size="lg" aria-disabled={!sig} className="md:w-auto md:min-w-48 md:justify-self-start">Tanda Tangani</SubmitButton>
    </>
  );
}

// Stays mounted when the consent is gone so the result of a withdrawal shows (no active consent: only the notice). The reason and the
// idempotency key live here, outside the dialog: a refusal or a close keeps both, and only a new answer (n) draws a fresh key.
type Ending = { ctx: RenderedContext; visit: string; consent: string | null };
type EndWords = { button: string; title: string; about: string; form: string; field: string; placeholder: string; pending: string; danger: boolean };
const NO_REASON = "Pasien tidak menyebutkan alasan";
const WITHDRAW: EndWords = {
  button: "Tarik Persetujuan", title: "Tarik persetujuan pasien?", form: "Tarik persetujuan", field: "Alasan penarikan", placeholder: "Tulis alasan penarikan persetujuan", pending: "Menarik…", danger: true,
  about: "Tindakan dalam rencana ini baru dapat dilakukan setelah ada persetujuan baru. Versi yang ditarik tetap tersimpan di riwayat.",
};
export function WithdrawForm(p: Ending) {
  return <EndForm {...p} action={withdrawAction} w={WITHDRAW} />;
}
// The patient changed their mind about refused items (0248): the refusal stays in the history and a consent is asked again.
export function EndRefusalForm({ names, ...p }: Ending & { names: string[] }) {
  return <EndForm {...p} action={endRefusalAction} w={{
    button: "Pasien Berubah Pikiran", title: "Akhiri penolakan pasien?", form: "Akhiri penolakan", field: "Keterangan pasien", placeholder: "Contoh: setuju setelah dijelaskan ulang", pending: "Menyimpan…", danger: false,
    about: `Berlaku untuk ${names.join(", ")}. Penolakannya tetap tersimpan di riwayat, dan pasien menandatangani persetujuan sebelum tindakan dimulai.`,
  }} />;
}

function EndForm({ ctx, visit, consent, action, w }: Ending & { action: typeof withdrawAction; w: EndWords }) {
  const [s, act] = useActionState<ConsentFormState, FormData>(action, {});
  const id = useId();
  const n = s.n ?? 0;
  const [reason, setReason] = useState("");
  const [key, setKey] = useState(() => ({ n, consent, id: crypto.randomUUID() }));
  if (key.n !== n || key.consent !== consent) {
    setKey({ n, consent, id: crypto.randomUUID() });
    if (s.ok) setReason("");
  }
  if (!consent) return s.ok || s.error ? <FormNotice answer={s} /> : null;
  return (
    <Dialog>
      <DialogTrigger asChild><Button type="button" variant="ghost" className={`-ml-4 justify-self-start${w.danger ? " text-destructive" : ""}`}>{w.button}</Button></DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="pr-10 leading-6">{w.title}</DialogTitle>
          <DialogDescription>{w.about}</DialogDescription>
        </DialogHeader>
        <form action={act} aria-label={w.form} className="grid min-w-0 gap-3">
          <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key.id} />
          <input type="hidden" name="visit" value={visit} /><input type="hidden" name="consent" value={consent} />
          <div className="grid min-w-0 gap-1">
            <label htmlFor={`${id}-r`} className={FIELD_LABEL}>{w.field}</label>
            <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={w.placeholder} className={input} />
            {/* a patient need not give a reason (Permenkes 290/2008 Pasal 5) */}
            {w.danger && <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => setReason(NO_REASON)}>{NO_REASON}</Button>}
          </div>
          {s.error && <FormNotice answer={s} />}
          <div className="flex min-w-0 flex-wrap justify-end gap-2">
            <DialogClose asChild><Button type="button" variant="outline">Batal</Button></DialogClose>
            <SubmitButton variant={w.danger ? "destructive" : "default"} pendingLabel={w.pending}>{w.button}</SubmitButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ReviewForm({ ctx, visit, exam, item, name }: { ctx: RenderedContext; visit: string; exam: string; item: string; name: string }) {
  const [s, act] = useActionState<ConsentFormState, FormData>(reviewAction, {});
  const id = useId();
  const n = s.n ?? 0;
  const [note, setNote] = useState({ n, text: "" }); // a refusal keeps the note, a stored answer clears it
  if (note.n !== n) setNote({ n, text: s.ok ? "" : note.text });
  return (
    <form action={act} aria-label={`Kontraindikasi ${name}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="visit" value={visit} />
      <input type="hidden" name="exam" value={exam} /><input type="hidden" name="item" value={item} />
      <label htmlFor={`${id}-r`} className={FIELD_LABEL}>Catatan (wajib bila ditahan)</label>
      <input id={`${id}-r`} name="reason" maxLength={500} value={note.text} onChange={(e) => setNote({ n, text: e.target.value })}
        onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); /* it would press the first of the two answers */ }} placeholder="Tulis catatan peninjauan" className={input} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <SubmitButton name="decision" value="cleared" variant="outline">Aman Dilakukan</SubmitButton>
        <SubmitButton name="decision" value="blocked" variant="destructive">Tahan</SubmitButton>
      </div>
      <FormNotice answer={s} />
    </form>
  );
}
