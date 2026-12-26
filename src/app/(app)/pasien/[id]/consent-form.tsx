"use client";
// Catat Persetujuan, a file of its own: the photo card of a visit asks for one consent and loads only this form.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type ConsentState, grantAction } from "./actions";
import type { Texts } from "./data";
import { useFocusBack } from "../_components/focus";
import { CHANNEL, PURPOSE } from "./labels";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormNotice } from "../../../../components/ui/form-notice";
import { Key } from "../../../../components/ui/form-key";

const hintCls = "m-0 max-w-[70ch] text-xs text-muted-foreground";

export function Channel({ value }: { value?: string }) {
  return (
    <Field label="Disampaikan lewat">
      {(c) => (
        <FormSelect {...c} name="channel" defaultValue={value ?? "in_person"}>
          {Object.entries(CHANNEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </FormSelect>
      )}
    </Field>
  );
}

// Catat Persetujuan: the purposes not active now; the text in force is shown and posted with the grant.
// `only` with `path`: one purpose asked for on the page that needs it (the photo card of a visit), so nobody leaves that page.
export function GrantConsent({ ctx, patient, texts, active, only, path }: { ctx: RenderedContext; patient: string; texts: Texts; active: string[]; only?: string; path?: string }) {
  const [s, act, pending] = useActionState<ConsentState, FormData>(grantAction, {});
  // Purposes whose text is published first (they can be recorded now); an unpublished one stays listed, marked, and last.
  const open = Object.keys(PURPOSE).filter((p) => !active.includes(p) && (!only || p === only)).sort((a, b) => Number(!texts[a]) - Number(!texts[b]));
  const at = useFocusBack(s.n ?? 0);
  const [picked, setPurpose] = useState(s.values?.purpose ?? open[0] ?? "");
  if (open.length === 0) return <><p className={hintCls}>Semua jenis persetujuan sudah aktif.</p><FormNotice answer={s} /></>;
  // A purpose just recorded leaves the list: fall back to the first open one, so the text shown is
  // always the selected purpose's (found in the browser check).
  const purpose = open.includes(picked) ? picked : open[0];
  const text = texts[purpose] ?? null;
  return (
    <form action={act} key={`g${s.n ?? 0}`} ref={at} tabIndex={-1} aria-label="Catat persetujuan" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key />
      <input type="hidden" name="patient" value={patient} />
      <input type="hidden" name="text" value={text?.id ?? ""} />
      {path && <input type="hidden" name="path" value={path} />}
      {only ? <input type="hidden" name="purpose" value={purpose} /> : <Field label="Jenis persetujuan">
        {(c) => (
          <FormSelect {...c} name="purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
            {open.map((p) => <option key={p} value={p}>{texts[p] ? PURPOSE[p] : `${PURPOSE[p]} (teks belum terbit)`}</option>)}
          </FormSelect>
        )}
      </Field>}
      {text ? (
        <figure className="m-0 grid min-w-0 gap-1">
          <figcaption className={hintCls}>Teks yang ditunjukkan ke pasien</figcaption>
          <blockquote className="m-0 max-w-[70ch] whitespace-pre-wrap rounded-md bg-muted p-4 text-sm leading-relaxed [overflow-wrap:anywhere]">{text.body}</blockquote>
        </figure>
      ) : (
        <p className={hintCls}>Teks persetujuan ini belum diterbitkan. Owner menerbitkannya di Privasi.</p>
      )}
      <Channel value={s.values?.channel} />
      <FormNotice answer={s} />
      <FormFoot><Button type="submit" variant="outline" aria-disabled={pending || !text} disabled={!text}>Catat Persetujuan</Button></FormFoot>
    </form>
  );
}
