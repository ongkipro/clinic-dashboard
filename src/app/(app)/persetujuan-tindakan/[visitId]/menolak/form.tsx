"use client";
// The form of Pasien Menolak: which treatments, why, the text as it will be signed, and the signature. Every value is state, so a refusal by the
// server keeps what was chosen and typed; the pad clears when the text under it changes (a signature belongs to the text it was put under).
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot, FormSection } from "../../../../../components/templates/form-page";
import { Button } from "../../../../../components/ui/button";
import { Field } from "../../../../../components/ui/field";
import { FormInput } from "../../../../../components/ui/form-input";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormSelect } from "../../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_INPUT } from "../../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import type { RefusalParts } from "../../../../../modules/clinical/consent/refusal-text";
import { refusalText } from "../../../../../modules/clinical/consent/refusal-text";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { type ConsentFormState, refuseAction } from "../../actions";
import { SignaturePad } from "../../forms";
import { RELATION_LABEL } from "../../labels";

const CHOICE = "flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-3 text-sm font-medium text-foreground [overflow-wrap:anywhere]";

export function RefuseForm({ ctx, visit, plan, parts, names, guardianRequired, back }: {
  ctx: RenderedContext; visit: string; plan: string; parts: RefusalParts; names: Record<string, string>; guardianRequired: boolean; back: string;
}) {
  const [s, act, pending] = useActionState<ConsentFormState, FormData>(refuseAction, {});
  const n = s.n ?? 0;
  const [chosen, setChosen] = useState<string[]>(parts.items.length === 1 ? [parts.items[0].plan_item_id] : []);
  const [reason, setReason] = useState("");
  const [signer, setSigner] = useState(guardianRequired ? "guardian" : "patient");
  const [guardian, setGuardian] = useState("");
  const [relation, setRelation] = useState("");
  const [key, setKey] = useState(() => ({ n, id: crypto.randomUUID() }));
  const [sig, setSig] = useState({ of: "", image: "" });
  if (key.n !== n) {
    setKey({ n, id: crypto.randomUUID() });
    setSig({ of: "", image: "" });
    if (s.ok) { setChosen([]); setReason(""); }
  }
  const items = parts.items.filter((i) => chosen.includes(i.plan_item_id)).map((i) => i.plan_item_id);
  const text = refusalText(parts, items, reason);
  const under = `${n}|${signer}|${guardian}|${relation}|${text}`;
  const image = sig.of === under ? sig.image : "";
  const missing = items.length === 0 ? "Pilih tindakan yang ditolak." : reason.trim().length < 3 ? "Tulis alasan pasien." : !image ? "Minta pasien atau wali menandatangani." : "";
  if (parts.items.length === 0 || (s.ok && chosen.length === 0 && !reason)) {
    return (
      <FormSection title={s.ok ? "Penolakan tercatat" : "Tidak ada tindakan yang dapat ditolak"} stacked
        foot={<FormFoot><Button asChild><Link href={back} className="no-underline">Buka Persetujuan Tindakan</Link></Button></FormFoot>}>
        {s.ok ? <FormNotice answer={s} /> : <p className={FIELD_HINT}>Semua tindakan dalam rencana ini sudah ditolak atau sudah dimulai.</p>}
      </FormSection>
    );
  }
  return (
    <form action={act} aria-label="Pasien menolak tindakan" className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-2">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="key" value={key.id} /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="plan" value={plan} />
      <input type="hidden" name="shown" value={text} /><input type="hidden" name="signature" value={image} /><input type="hidden" name="signer" value={signer} />
      {items.map((i) => <input key={i} type="hidden" name="item" value={i} />)}
      {/* read first, then signed: the signature stands beside the text on a wide page and after it everywhere else */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <FormSection title="Yang ditolak" stacked description="Tindakan yang tidak dipilih tetap mengikuti persetujuannya sendiri.">
        <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0">
          <legend className="sr-only">Tindakan yang ditolak</legend>
          {parts.items.map((i) => (
            <label key={i.plan_item_id} className={CHOICE}>
              <input type="checkbox" defaultChecked={chosen.includes(i.plan_item_id)} disabled={pending} className="size-4 shrink-0 accent-primary"
                onChange={(e) => { const on = e.currentTarget.checked; setChosen((c) => (on ? [...c, i.plan_item_id] : c.filter((x) => x !== i.plan_item_id))); }} />
              {names[i.plan_item_id] ?? i.line}
            </label>
          ))}
        </fieldset>
        <Field label="Alasan pasien" help="Tulis dengan kata pasien sendiri. Alasan ini ikut tercetak.">
          {(c) => <input {...c} name="reason" value={reason} onChange={(e) => setReason(e.target.value)} readOnly={pending} maxLength={500} placeholder="Contoh: ingin menunda dulu" className={FIELD_INPUT} />}
        </Field>
      </FormSection>
      <FormSection title="Teks penolakan" stacked description="Bacakan dan jelaskan akibatnya kepada pasien atau wali sebelum tanda tangan.">
        <pre tabIndex={0} aria-label="Teks penolakan tindakan" className="m-0 max-h-[24rem] min-w-0 overflow-auto rounded-md border border-border bg-background p-[16px] font-[inherit] text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{items.length > 0 ? text : "Pilih tindakan yang ditolak dulu. Teksnya tampil di sini."}</pre>
      </FormSection>
      </div>
      <FormSection title="Tanda tangan" stacked description={guardianRequired ? "Pasien di bawah 18 tahun atau bayi: wali yang menandatangani." : undefined}
        foot={
          <FormFoot note={missing || undefined}>
            <Button asChild variant="outline"><Link href={back} className="no-underline">Batal</Link></Button>
            <SubmitButton aria-disabled={!!missing} pendingLabel="Menyimpan…">Simpan Penolakan</SubmitButton>
          </FormFoot>
        }>
        <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0">
          <legend className="mb-1 text-sm font-medium text-foreground">Yang menandatangani</legend>
          <div className="flex min-w-0 flex-wrap gap-x-6">
            {(guardianRequired ? ["guardian"] : ["patient", "guardian"]).map((v) => (
              <label key={v} className={CHOICE}>
                <input type="radio" name="signer_choice" value={v} defaultChecked={signer === v} disabled={pending} onChange={() => setSigner(v)} className="size-4 accent-primary" />
                {v === "patient" ? "Pasien" : "Wali"}
              </label>
            ))}
          </div>
        </fieldset>
        {signer === "guardian" && (
          <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
            <Field label="Nama wali">{(c) => <FormInput {...c} lock="letters" name="guardian_name" required minLength={2} maxLength={120} value={guardian} onChange={(e) => setGuardian(e.target.value)} placeholder="Masukkan nama lengkap wali" />}</Field>
            <Field label="Hubungan">{(c) => <FormSelect {...c} name="guardian_relation" required value={relation} onValueChange={setRelation} options={[{ value: "", label: "Pilih hubungan", disabled: true }, ...Object.entries(RELATION_LABEL).map(([value, label]) => ({ value, label }))]} />}</Field>
          </div>
        )}
        <SignaturePad key={under} onChange={(i) => setSig({ of: under, image: i })} disabled={pending} />
        <p className={FIELD_HINT}>Bila pasien tidak mau menandatangani, tidak ada yang perlu disimpan di sini: tanpa persetujuan, tindakan tetap tidak dapat dimulai. Uang yang sudah dibayar diurus di Kasir.</p>
        {s.error && <FormNotice answer={s} />}
      </FormSection>
    </form>
  );
}
