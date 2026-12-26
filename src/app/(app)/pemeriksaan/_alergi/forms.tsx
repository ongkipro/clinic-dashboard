"use client";
// Allergy forms (rules 108, 109; P20). Catat Alergi keeps what was typed after a refusal and says what happened in place. The doctor's decisions share one
// answer line: a cleared allergy leaves the list, its answer does not. Clearing names the allergy and the patient and needs a reason.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_INPUT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { useOpenFocus } from "../../../../components/ui/open-focus";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { Answer } from "../action-context";
import { ConfirmSubmit } from "../../kasir/confirm";
import { addAllergyAction, decideAllergyAction } from "./actions";

type Where = { ctx: RenderedContext; visit: string; back: string };
const hint = "m-0 text-sm text-muted-foreground";
function Hidden({ ctx, visit, back }: Where) {
  return (<><ContextFields ctx={ctx} /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="back" value={back} /></>);
}

// `doctor`: recorded and verified at once. Everybody else: "belum diverifikasi" until a doctor decides.
export function AddAllergy({ doctor = false, ...at }: Where & { doctor?: boolean }) {
  const [s, act] = useActionState<Answer, FormData>(addAllergyAction, {});
  const [value, setValue] = useState("");
  const [seen, setSeen] = useState(0);
  if ((s.n ?? 0) !== seen) {
    setSeen(s.n ?? 0);
    if (s.ok) setValue("");
  }
  const id = useId();
  return (
    <Disclosure summary="Catat Alergi" className="basis-full">
      <form action={act} aria-label="Catat alergi" className="grid min-w-0 gap-2 pb-2 pt-1">
        <Hidden {...at} /><Key key={s.n ?? 0} />
        <label htmlFor={id} className={FIELD_LABEL}>Alergi yang disebut pasien</label>
        <input id={id} name="allergy" required minLength={2} maxLength={200} value={value} onChange={(e) => setValue(e.target.value)} placeholder="Contoh: penisilin" aria-describedby={`${id}-h`} className={FIELD_INPUT} />
        <p id={`${id}-h`} className={hint}>{doctor ? "Langsung tampil sebagai alergi terverifikasi untuk semua petugas." : "Langsung tampil sebagai peringatan. Dokter yang memverifikasi."}</p>
        <SubmitButton variant="outline" className="justify-self-start">Simpan Alergi</SubmitButton>
      </form>
      <FormNotice answer={s} />
    </Disclosure>
  );
}

export type Standing = { fact_id: string; value: string; shown: string; verified: boolean; source: string };
export function AllergyDecisions({ patient, items, ...at }: Where & { patient: string; items: Standing[] }) {
  const [s, act, pending] = useActionState<Answer, FormData>(decideAllergyAction, {});
  // A saved decision closes the open field; a refusal keeps it with its text.
  const [saved, setSaved] = useState(0);
  if (s.ok && (s.n ?? 0) !== saved) setSaved(s.n ?? 0);
  return (
    <div className="grid min-w-0 basis-full gap-3">
      {items.length > 0 && (
        <ul aria-label="Keputusan dokter per alergi" className="m-0 grid min-w-0 list-none gap-3 p-0">
          {items.map((x) => <Decision key={`${x.fact_id}${saved}`} item={x} patient={patient} act={act} pending={pending} n={s.n ?? 0} {...at} />)}
        </ul>
      )}
      <FormNotice answer={s} />
    </div>
  );
}
function Decision({ item, patient, act, pending, n, ...at }: Where & { item: Standing; patient: string; act: (f: FormData) => void; pending: boolean; n: number }) {
  // The version the open field stands for: another action may refresh the row under the text being typed.
  const [open, setOpen] = useState<{ kind: "corrected" | "cleared"; shown: string } | null>(null);
  const [value, setValue] = useState("");
  const { form: formRef, opener: openerRef } = useOpenFocus<HTMLDivElement>(open !== null);
  const id = useId();
  const start = (kind: "corrected" | "cleared") => { setOpen({ kind, shown: item.shown }); setValue(kind === "corrected" ? item.value : ""); };
  return (
    <li className="min-w-0">
      <form action={act} aria-label={`Keputusan alergi ${item.value}`} className={open ? "grid min-w-0 gap-2" : "flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2"}>
        <Hidden {...at} /><Key key={n} />
        <input type="hidden" name="fact" value={item.fact_id} /><input type="hidden" name="shown" value={open?.shown ?? item.shown} />
        {open && <input type="hidden" name="decision" value={open.kind} />}
        <p className="m-0 text-sm [overflow-wrap:anywhere]"><strong>{item.value}</strong> <span className="text-muted-foreground">{`· ${item.source}`}</span></p>
        {!open ? (
          <div className="flex min-w-0 flex-wrap gap-2">
            {!item.verified && <Button type="submit" name="decision" value="confirmed" variant="outline" aria-disabled={pending}>Benar</Button>}
            <Button type="button" variant={item.verified ? "outline" : "ghost"} ref={openerRef} onClick={() => start("corrected")}>Koreksi</Button>
            <Button type="button" variant="ghost" onClick={() => start("cleared")}>Hapus</Button>
          </div>
        ) : (
          <div ref={formRef} className="grid min-w-0 gap-2">
            <label htmlFor={id} className={FIELD_LABEL}>{open.kind === "corrected" ? "Alergi yang benar" : `Alasan menghapus alergi ${item.value}`}</label>
            <input id={id} name={open.kind === "corrected" ? "value" : "reason"} required minLength={open.kind === "corrected" ? 2 : 3} maxLength={open.kind === "corrected" ? 500 : 300} value={value} onChange={(e) => setValue(e.target.value)}
              placeholder={open.kind === "corrected" ? "Tulis alergi yang benar" : "Contoh: sudah diuji, bukan alergi"} className={FIELD_INPUT} />
            <div className="flex min-w-0 flex-wrap items-start gap-2">
              {open.kind === "corrected"
                ? <Button type="submit" variant="outline" aria-disabled={pending}>Simpan Koreksi</Button>
                : <ConfirmSubmit label="Hapus Alergi" pending={pending}
                    ask={(f) => (String(f.get("reason") ?? "").trim().length < 3 ? null : `Hapus alergi ${item.value} dari catatan ${patient}? Peringatan ini tidak tampil lagi untuk perawat dan apoteker.`)} />}
              <Button type="button" variant="ghost" onClick={() => setOpen(null)}>Kembali</Button>
            </div>
          </div>
        )}
      </form>
    </li>
  );
}
