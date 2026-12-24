"use client";
// "Saya Sudah Menjelaskan" (0271; CLINICAL-24): a doctor confirms the explanation over the text above, before the signature. Under the new text the doctor also
// writes product and area per treatment. Typed values survive a refusal; the key changes only after a known answer.
import { useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { ConsentText } from "../../../../modules/clinical/consent/consent";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { useTyped } from "../../keluhan/typed";
import type { PaperState } from "../../pelimpahan/run";
import { explainAction } from "../paper-actions";

export function useKey(n: number) {
  const [key, setKey] = useState(() => ({ n, id: crypto.randomUUID() }));
  if (key.n !== n) setKey({ n, id: crypto.randomUUID() });
  return key.id;
}

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
/** `at`: the moment of the explanation, written by the server. `doctor`: the reader is a doctor. `signed`: the patient has signed; only another product or area is offered. */
export function ExplainBox({ ctx, visit, plan, text, doctor, at, signed = false }: { ctx: RenderedContext; visit: string; plan: string; text: ConsentText; doctor: boolean; at: string | null; signed?: boolean }) {
  const { s, act, typed } = useTyped<PaperState>(explainAction);
  const key = useKey(s.n ?? 0);
  const waits = !!text.rule && text.items.some((i) => i.risky);
  const form = text.can_explain && text.base_hash && (
    <form action={act} aria-label="Konfirmasi penjelasan dokter" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><input type="hidden" name="key" value={key} />
      <input type="hidden" name="visit" value={visit} /><input type="hidden" name="plan" value={plan} /><input type="hidden" name="base_hash" value={text.base_hash} />
      {text.rule && text.items.map((i) => (
        <Field key={i.plan_item_id} label={`Produk dan area: ${i.name}`} help={i.risky ? undefined : "Boleh dikosongkan."}>
          {(c) => <input {...c} name={`scope_${i.plan_item_id}`} required={!!i.risky} minLength={2} maxLength={200} defaultValue={typed(`scope_${i.plan_item_id}`, i.scope)} placeholder="Contoh: nama produk, dahi" className={FIELD_INPUT} />}
        </Field>
      ))}
      <SubmitButton variant="outline" pendingLabel="Menyimpan…" className="justify-self-start">Saya Sudah Menjelaskan</SubmitButton>
    </form>
  );
  const change = text.rule && form && <Disclosure summary="Ubah produk atau area"><div className="grid min-w-0 gap-2 pt-2"><p className={muted}>Setelah diubah, pasien menandatangani teks yang baru.</p>{form}</div></Disclosure>;
  if (signed) return <section aria-label="Penjelasan dokter" className="grid min-w-0 gap-3 border-t border-border pt-4">{change}<FormNotice answer={s} /></section>;
  return (
    <section aria-label="Penjelasan dokter" className="grid min-w-0 gap-3 border-t border-border pt-4">
      {text.explained ? <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{`Dijelaskan oleh ${text.explained.by}${at ? `, ${at}` : ""}`}</p>
        : <p className={muted}>{waits ? "Tanda tangan menunggu dokter mengonfirmasi bahwa isi teks ini sudah dijelaskan." : "Belum ada dokter yang mengonfirmasi penjelasan. Nama penjelas belum tercetak di dokumen."}</p>}
      {!text.explained ? form : change}
      {/* UU 17/2023 Pasal 293(8): a warning, nothing is blocked. The rule who counts is the database's (0276). */}
      {text.witness === false && !(waits && !text.explained) && <p role="note" className="m-0 rounded-lg border border-warning/25 bg-warning-soft/40 px-3 py-2 text-sm text-foreground">{text.explained ? "Belum ada saksi. Minta perawat atau tenaga kesehatan lain yang mengambil tanda tangan." : "Belum ada saksi. Dokter mengonfirmasi penjelasannya dulu, lalu perawat atau tenaga kesehatan lain yang mengambil tanda tangan."}</p>}
      {doctor && !text.can_explain && !text.explained && <p className={muted}>STR atau SIP Anda belum tercatat berlaku di cabang ini, jadi dokter lain yang mengonfirmasi.</p>}
      <FormNotice answer={s} />
    </section>
  );
}
