"use client";
// Parts shared by the Katalog and Master Layanan forms: the grouped rupiah field and a closed optional group.
import Link from "next/link";
import { useRef, useState } from "react";
import { FormFoot } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { FormInput, type InputLockMode } from "../../../components/ui/form-input";
import { type FormAnswer, FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";
import { wholeOf } from "../../../lib/form";
import { formatQtyId, parseWholeId } from "../../../modules/import/sheet";
import { SCOPE_LABEL } from "./labels";

const MAX = 9_999_999_999_999;
/** A stored or refused amount as people type it ("1.200.000"); what the number rule refuses stays as typed. */
export const groupedRupiah = (raw: string) => {
  const n = parseWholeId(raw, MAX);
  return n === null ? raw : formatQtyId(n);
};

/** Digits regrouped after a typed edit, and where the cursor stands with the same digits to its right. */
export function regroup(value: string, caret: number, erased: boolean): { value: string; caret: number } {
  const next = (value.startsWith("-") ? "-" : "") + value.replace(/\D/g, "").replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  let right = value.slice(caret).replace(/\D/g, "").length;
  let at = next.length;
  while (right > 0 && at > 0) if (/\d/.test(next[--at])) right--;
  if (erased && next[at - 1] === ".") at--; // the next Backspace takes a digit, not the dot that would come back
  return { value: next, caret: at };
}

/** Whether the points are ours to set after an edit: the text was grouped before and no mark was typed, or it is a whole amount. A typed "100.5" keeps
 *  its point and is refused; it is never read as 1005. */
export const groups = (before: string, now: string, typed: string | null) => !Number.isNaN(wholeOf(now)) || ((before === "" || !Number.isNaN(wholeOf(before))) && !/[.,]/.test(typed ?? ""));

/** Whole rupiah, grouped while typing. A pasted value is left as it is: the server refuses "1.5", it is never read as 15. */
export function RupiahField({ name, label, value, help, error, placeholder }: {
  name: string; label: string; value: string; help?: string; error?: string; placeholder: string;
}) {
  const before = useRef("");
  return (
    <Field label={label} help={help} error={error}>
      {(c) => (
        <FormInput {...c} lock="rupiah" name={name} defaultValue={groupedRupiah(value)} placeholder={placeholder} className="tabular-nums"
          onFocus={(e) => { before.current = e.currentTarget.value; }}
          onChange={(e) => {
            const el = e.currentTarget, was = before.current;
            before.current = el.value;
            const { inputType: kind = "", data } = e.nativeEvent as InputEvent;
            if (!/^(insertText|delete)/.test(kind) || !groups(was, el.value, data)) return;
            const next = regroup(el.value, el.selectionStart ?? el.value.length, kind === "deleteContentBackward");
            el.value = before.current = next.value;
            el.setSelectionRange(next.caret, next.caret);
          }} />
      )}
    </Field>
  );
}

export function TextField({ name, label, value, help, error, lock = "none", placeholder }: {
  name: string; label: string; value: string; help?: string; error?: string; lock?: InputLockMode; placeholder: string;
}) {
  return (
    <Field label={label} help={help} error={error}>
      {(c) => <FormInput {...c} lock={lock} name={name} defaultValue={value} placeholder={placeholder} />}
    </Field>
  );
}

/** Whether a group holds anything: a typed value other than 0, or a ticked box (an amount kept behind an unticked box is nothing). */
const anyFilled = (el: Element) => Array.from(el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input:not([type=hidden], [name=booking_dp_amount]), textarea"))
  .some((i) => (i instanceof HTMLInputElement && i.type === "checkbox" ? i.checked : !["", "0"].includes(i.value.trim())));

/** An optional group: closed, its line says whether it holds something (`holds` names it better where the form knows). Its fields are
 *  posted whether it is open or not. `open` turns true for a refusal about one of its fields. */
export function OptionalGroup({ id, title, filled, holds, note, open, children }: {
  id: string; title: string; filled: boolean; holds?: string; note?: string; open?: boolean; children: React.ReactNode;
}) {
  const [typed, setTyped] = useState(filled);
  return (
    <Disclosure id={id} tone="heading" open={open || undefined} className="rounded-[var(--radius-group)] border border-border bg-card px-[16px] py-1.5 min-[700px]:px-[24px] min-[700px]:py-2.5 [&>summary]:w-full [&>summary]:flex-row-reverse [&>summary]:justify-between [&>summary]:pr-0"
      summary={<>{title} <span className="inline-block text-sm font-normal text-muted-foreground">· {holds ?? (typed ? "terisi" : "belum diisi")}</span></>}>
      <div role="group" aria-label={title} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 pb-3 pt-2" onInput={(e) => setTyped(anyFilled(e.currentTarget))}>
        {note && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{note}</p>}
        {children}
      </div>
    </Disclosure>
  );
}

/** The end of both forms, in the flow of the page, so it covers no field: the answer, what the save asks for, Batal and the save button. */
export function FormEnd({ answer, note, cancelHref, pending, children }: { answer: FormAnswer; note?: string; cancelHref: string; pending: boolean; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 gap-3 border-t border-border pt-4">
      <FormNotice answer={answer} />
      <FormFoot note={<span aria-live="polite">{note}</span>}>
        <Button asChild variant="outline"><Link href={cancelHref} className="no-underline">Batal</Link></Button>
        <SubmitButton aria-disabled={pending}>{children}</SubmitButton>
      </FormFoot>
    </div>
  );
}

/** One tick box, its whole line pressable. Uncontrolled (HYG-AUDIT-96: a controlled one comes back unticked after a form reset). */
export function Tick({ children, ...input }: Omit<React.ComponentProps<"input">, "checked" | "type">) {
  return (
    <label className="flex min-h-[var(--target)] items-center gap-2 text-sm font-medium">
      <input {...input} type="checkbox" className="size-5 shrink-0" />
      {children}
    </label>
  );
}

export function ScopeTicks({ value }: { value: string[] }) {
  return (
    <fieldset className="grid min-w-0 gap-1 border-0 p-0">
      <legend className="text-sm font-medium">Komisi untuk</legend>
      <div className="flex flex-wrap gap-x-5">
        {Object.entries(SCOPE_LABEL).map(([k, l]) => <Tick key={k} name="commission_scope" value={k} defaultChecked={value.includes(k)}>{l}</Tick>)}
      </div>
    </fieldset>
  );
}
