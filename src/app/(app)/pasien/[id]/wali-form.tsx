"use client";
// Kartu Wali: the guardians of a patient and the forms to add, correct and end one. The answer and the open form belong to the card, not to a row:
// a correction gives the guardian a new id and an ended one leaves the list, so a row could not say "Data wali diperbarui." any more. One form is open
// at a time. The key is new for every opened form and after a known answer, and stays after an unknown one (`keep`: a resend replays).
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { PatientView } from "../../../../modules/patients/patients";
import { useFocusBack } from "../_components/focus";
import { GuardianFields } from "../_components/guardian-fields";
import { type EditState, guardianAction } from "./actions";

const box = "grid w-full min-w-0 gap-4 min-[640px]:rounded-[var(--radius-group)] min-[640px]:border min-[640px]:border-border min-[640px]:p-4";
const boxTitle = "m-0 text-sm font-semibold text-foreground";
const hintCls = "m-0 max-w-[70ch] text-xs text-muted-foreground";

type Guardian = PatientView["guardians"][number];
type Open = { mode: "add" } | { mode: "edit" | "end"; guardian: Guardian };

/** `rows`: each guardian with its line as the page draws it (name, relation, phone, paper, call link). `empty`: the sentence without a guardian. */
export function GuardianCard({ ctx, patient, rows, empty, canEdit }: {
  ctx: RenderedContext; patient: string; rows: { guardian: Guardian; view: React.ReactNode }[]; empty: string; canEdit: boolean;
}) {
  const [s, act, pending] = useActionState<EditState, FormData>(guardianAction, {});
  const [open, setOpen] = useState<Open | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [seen, setSeen] = useState(0);
  const [past, setPast] = useState(0); // answers up to here belong to a form that was left
  const n = s.n ?? 0;
  if (n !== seen) {
    setSeen(n);
    if (!s.keep) setKey(crypto.randomUUID());
    if (s.ok) setOpen(null);
  }
  const answer: EditState = n > past ? s : {};
  const at = useFocusBack(`${open ? `${open.mode}${open.mode === "add" ? "" : open.guardian.id}` : ""}-${n}`);
  const show = (next: Open | null) => {
    setPast(n);
    setKey(crypto.randomUUID());
    setOpen(next);
  };
  const form = open && (
    <form action={act} key={`${open.mode}${n}`} tabIndex={-1} className={box}
      aria-label={open.mode === "add" ? "Tambah wali" : open.mode === "edit" ? `Ubah data wali ${open.guardian.name}` : `Akhiri wali ${open.guardian.name}`}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="key" value={key} />
      <input type="hidden" name="patient" value={patient} />
      <input type="hidden" name="mode" value={open.mode} />
      {open.mode !== "add" && <input type="hidden" name="guardian" value={open.guardian.id} />}
      <h3 className={boxTitle}>{open.mode === "add" ? "Tambah wali" : open.mode === "edit" ? "Ubah data wali" : `Akhiri wali ${open.guardian.name}`}</h3>
      {open.mode === "end" ? (
        <>
          <p className={hintCls}>Wali ini tidak lagi tercatat untuk pasien. Riwayatnya tetap disimpan.</p>
          <Field label="Alasan">{(c) => <input {...c} className={FIELD_INPUT} name="reason" defaultValue={answer.values?.reason ?? ""} maxLength={300} placeholder="Contoh: wali sudah berganti" autoComplete="off" />}</Field>
        </>
      ) : (
        <GuardianFields values={answer.values ?? (open.mode === "edit"
          ? { g_name: open.guardian.name, g_relation: open.guardian.relation, g_phone: open.guardian.phone ?? "", g_document: open.guardian.document ?? "" } : undefined)} />
      )}
      <FormNotice answer={answer} />
      <FormFoot>
        <Button type="button" variant="outline" disabled={pending} onClick={() => show(null)}>Batal</Button>
        <Button type="submit" variant={open.mode === "end" ? "destructive" : undefined} disabled={pending} aria-disabled={pending}>{open.mode === "end" ? "Akhiri Wali" : "Simpan Wali"}</Button>
      </FormFoot>
    </form>
  );
  // The guardian a form is about can be gone after a refresh (somebody else ended or corrected it): the form then stands under the list with its refusal.
  const inRow = open && open.mode !== "add" ? open.guardian.id : null;
  const placed = rows.some((r) => r.guardian.id === inRow);
  return (
    <div ref={at} className="grid min-w-0 gap-3">
      {rows.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{empty}</p> : (
        <ul className="m-0 grid list-none gap-3 p-0">
          {rows.map(({ guardian: g, view }) => (
            <li key={g.id} className="grid min-w-0 gap-1">
              {view}
              {g.id === inRow ? form : canEdit && (
                <div className="-ml-3 flex flex-wrap items-center gap-1">
                  <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => show({ mode: "edit", guardian: g })}>Ubah<span className="sr-only">{` ${g.name}`}</span></Button>
                  <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => show({ mode: "end", guardian: g })}>Akhiri<span className="sr-only">{` ${g.name}`}</span></Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && !placed && form}
      {!open && <FormNotice answer={answer} />}
      {canEdit && open?.mode !== "add" && <div><Button type="button" variant="outline" disabled={pending} onClick={() => show({ mode: "add" })}>Tambah Wali</Button></div>}
    </div>
  );
}
