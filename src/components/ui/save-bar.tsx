"use client";
// The foot of a form page: the answer, a muted note at the left, Batal and the save button at the right, under a hairline. From 700 px it is
// the end of the form and covers nothing. On a phone it stays in view above the tab bar, edge to edge, so a long form can be saved from
// anywhere and a refusal is seen; its ground runs on behind the tab bar, so no text shows between the two. On a very low window (keyboard
// open) it is the end of the form there too.
import { cn } from "cn";
import Link from "next/link";
import { buttonVariants } from "./button";
import { type FormAnswer, FormNotice } from "./form-notice";
import { FIELD_HINT } from "./form-styles";
import { AnsweredButton } from "./submit-button";

/** On the form: a field the keyboard moves to on a phone stops above the foot, not under it. */
export const ABOVE_SAVE_BAR = "max-[699px]:[&_:is(input,textarea,button,summary)]:scroll-mb-36";

const STICKY = "max-[699px]:sticky max-[699px]:bottom-0 max-[699px]:z-10 max-[699px]:mx-[calc(var(--space-4)*-1)] max-[699px]:mb-[calc((60px+env(safe-area-inset-bottom))*-1)] max-[699px]:px-[var(--space-4)] max-[699px]:pt-3 max-[699px]:pb-[calc(60px+0.75rem+env(safe-area-inset-bottom))] [@media(max-height:480px)]:static";

/** `sticky={false}`: nothing to save yet on a page that is mostly read, so on a phone too it is the plain end of the form. `details`: more about the answer (a list of conflicts), beside it. `said`: the result the button shows for a moment ("Terkirim"). An
 *  answer of one line takes the place of the note, so the buttons stay where they were pressed; one with a list stands above them. */
export function SaveBar({ answer, details, note, cancelHref, pending, said, sticky = true, children }: {
  answer: FormAnswer; details?: React.ReactNode; note?: React.ReactNode; cancelHref?: string; pending?: boolean; said?: string; sticky?: boolean; children: React.ReactNode;
}) {
  const answered = Boolean(answer.error || answer.ok);
  const above = Boolean(answer.error) && Boolean(details || (answer.fields && Object.keys(answer.fields).length > 1));
  return (
    <div data-slot="save-bar" className={cn("grid min-w-0 gap-3 border-t border-border bg-background pt-4", sticky && STICKY)}>
      {above && (
        <div className="grid min-w-0 gap-2 max-[699px]:max-h-[40vh] max-[699px]:overflow-y-auto">
          <FormNotice answer={answer} />
          {details}
        </div>
      )}
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        {answered && !above ? <FormNotice answer={answer} className="flex-[1_1_12rem] py-[7px]" /> : note && <p role="status" className={cn(FIELD_HINT, "min-w-0 flex-[1_1_12rem]")}>{note}</p>}
        {cancelHref && <Link href={cancelHref} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>Batal</Link>}
        {/* 8rem: "Simpan" keeps room for "Menyimpan…", so what runs can be read. */}
        <AnsweredButton answer={answer} said={said} aria-disabled={pending} className="min-w-32 max-[699px]:flex-1">{children}</AnsweredButton>
      </div>
    </div>
  );
}
