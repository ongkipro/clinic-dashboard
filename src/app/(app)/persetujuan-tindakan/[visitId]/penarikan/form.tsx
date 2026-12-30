"use client";
// The text of the withdrawal and its signature, or why there is none. The pad clears after every answer; what was typed stays.
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../../components/templates/form-page";
import { Button } from "../../../../../components/ui/button";
import { Field } from "../../../../../components/ui/field";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FIELD_INPUT } from "../../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import type { WithdrawalText } from "../../../../../modules/clinical/consent/rules";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import type { PaperState } from "../../../pelimpahan/run";
import { SignaturePad } from "../../forms";
import { withdrawalAction } from "../../paper-actions";
import { useKey } from "../../../../../components/ui/form-key";

const CHOICE = "flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-3 text-sm font-medium text-foreground";
export function WithdrawalForm({ ctx, consent, text, back }: { ctx: RenderedContext; consent: string; text: WithdrawalText; back: string }) {
  const [s, act, pending] = useActionState<PaperState, FormData>(withdrawalAction, {});
  const key = useKey(s.n ?? 0);
  const [mode, setMode] = useState("signed");
  const [why, setWhy] = useState("");
  // A signature belongs to the pad and the text it was drawn under: a cleared pad or another text leaves none behind to be sent.
  const pad = `${s.n ?? 0}-${text.content_hash}`;
  const [drawn, setDrawn] = useState({ pad: "", png: "" });
  const sig = drawn.pad === pad ? drawn.png : "";
  const setSig = (png: string) => setDrawn({ pad, png });
  if (text.recorded) {
    return (
      <FormSection title="Penarikan tertulis tersimpan" stacked foot={<FormFoot><Button asChild><Link href={back} className="no-underline">Buka Persetujuan Tindakan</Link></Button></FormFoot>}>
        {s.ok ? <FormNotice answer={s} /> : <p className="m-0 text-sm text-muted-foreground">Isinya ada di dokumen versi yang ditarik.</p>}
      </FormSection>
    );
  }
  const missing = mode === "signed" ? (sig ? "" : `Minta ${text.signer_name} menandatangani.`) : why.trim().length < 3 ? "Tulis alasannya." : "";
  return (
    <form action={act} aria-label="Penarikan tertulis" className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-2">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="key" value={key} /><input type="hidden" name="consent" value={consent} /><input type="hidden" name="hash" value={text.content_hash} />
      <input type="hidden" name="signature" value={mode === "signed" ? sig : ""} /><input type="hidden" name="mode" value={mode} />
      <FormSection title="Teks penarikan" stacked description="Persetujuannya sudah berhenti berlaku. Bacakan teks ini sebelum tanda tangan.">
        <pre tabIndex={0} aria-label="Teks penarikan persetujuan" className="m-0 max-h-[24rem] min-w-0 overflow-auto rounded-md border border-border bg-background p-[16px] font-[inherit] text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{text.text}</pre>
      </FormSection>
      <FormSection title="Tanda tangan" stacked description={`Ditandatangani ${text.signer_name}, orang yang dulu menyetujui.`}
        foot={<FormFoot note={missing || undefined}><Button asChild variant="outline"><Link href={back} className="no-underline">Batal</Link></Button><SubmitButton aria-disabled={!!missing} pendingLabel="Menyimpan…">Simpan</SubmitButton></FormFoot>}>
        <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0">
          <legend className="sr-only">Cara mencatat</legend>
          {[["signed", "Menandatangani sekarang"], ["unsigned", "Tidak mau menandatangani"]].map(([v, l]) => (
            <label key={v} className={CHOICE}><input type="radio" name="mode_choice" value={v} defaultChecked={mode === v} disabled={pending} onChange={() => { setMode(v); setSig(""); }} className="size-4 accent-primary" />{l}</label>
          ))}
        </fieldset>
        {mode === "signed" ? <SignaturePad key={pad} onChange={setSig} disabled={pending} />
          : <Field label="Alasan tidak menandatangani">{(c) => <input {...c} name="unsigned_reason" value={why} onChange={(e) => setWhy(e.target.value)} readOnly={pending} maxLength={500} placeholder="Contoh: pasien sudah pulang" className={FIELD_INPUT} />}</Field>}
        {s.error && <FormNotice answer={s} />}
      </FormSection>
    </form>
  );
}
