"use client";
// What every purchasing form shares, without the forms themselves: the stock and treatment pages use these too and load only this.
import { cn } from "cn";
import Link from "next/link";
import { FormFoot } from "../../../components/templates/form-page";
import { buttonVariants } from "../../../components/ui/button";
import { FormNotice } from "../../../components/ui/form-notice";
import type { BuyFormState } from "./actions";

export const GRID = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[36em]:grid-cols-2 @min-[80em]:grid-cols-3"; // the fields of a small form in a card, by the width of its container
export const ONE = "max-w-xl"; // the only field of such a form
// The cards of a form page (templates/form-page.tsx), then FormEnd. On a wide page all of them end where a FormSection does, unless FormColumns has two columns.
export const FORM = "grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4";
export const stay = (e: React.FormEvent) => e.preventDefault(); // onReset: what was typed survives a refusal

// A form whose address chooses its record (?po=, ?cabang=) gets a key from its page: Next keeps the state across those, and a draft for one PO is
// not a draft for another. One that was not saved keeps its draft; a saved one leaves on the server (actions.ts leave) and comes back empty.

/** The end of a form page: the answer, then Batal (back to the page before) and the save button. */
export function FormEnd({ answer, back, note, children }: { answer: BuyFormState; back: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="grid min-w-0 gap-3">
      <FormNotice answer={answer} />
      <FormFoot note={note}><Link href={back} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>Batal</Link>{children}</FormFoot>
    </div>
  );
}
export const BranchField = ({ branch }: { branch: string | null }) => (branch ? <input type="hidden" name="branch" value={branch} /> : null);
