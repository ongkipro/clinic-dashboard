"use client";
// The client parts of a bill with a waiting request: Tarik Permintaan (two steps), and KeepTyped around the payment sheet.
import { Fragment, startTransition, useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "../../../../components/ui/alert-dialog";
import { useAnnounce } from "../../../../components/ui/announcer";
import { Button } from "../../../../components/ui/button";
import { FormNotice } from "../../../../components/ui/form-notice";
import { Notice } from "../../../../components/ui/notice";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { rp } from "../labels";
import { withdrawRequestAction, type WithdrawState } from "../request-actions";

const ASK = {
  discount: ["Tarik permintaan diskon?", "Baris ini kembali ke harga normal dan bisa dibayar."],
  void: ["Tarik permintaan pembatalan?", "Tagihan tetap berlaku."],
} as const;

export function WithdrawRequest({ ctx, approval, invoice, what }: { ctx: RenderedContext; approval: string; invoice: string; what: keyof typeof ASK }) {
  const announce = useAnnounce(); // the button leaves the page with the request
  const [open, setOpen] = useState(false);
  const [s, act, pending] = useActionState<WithdrawState, FormData>(async (prev, f) => {
    const r = await withdrawRequestAction(prev, f);
    if (r.over) {
      setOpen(false);
      announce(r.over);
    }
    return r;
  }, {});
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild><Button type="button" variant="outline" size="sm" className="justify-self-start">Tarik Permintaan</Button></AlertDialogTrigger>
      <AlertDialogContent>
        <form method="post" onSubmit={(e) => { e.preventDefault(); if (pending) return; const f = new FormData(e.currentTarget); startTransition(() => act(f)); }} aria-label="Tarik permintaan" className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} /><input type="hidden" name="approval" value={approval} /><input type="hidden" name="invoice" value={invoice} /><input type="hidden" name="what" value={what} />
          <AlertDialogHeader>
            <AlertDialogTitle>{ASK[what][0]}</AlertDialogTitle>
            <AlertDialogDescription>{ASK[what][1]}</AlertDialogDescription>
          </AlertDialogHeader>
          <FormNotice answer={s} />
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Biarkan Menunggu</AlertDialogCancel>
            <Button type="submit" aria-disabled={pending}>{pending ? "Menarik…" : "Tarik Permintaan"}</Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export type Drawn = { waits: string; /** what can be paid now */ payable: number; n: number; note: boolean };
/** What the sheet does when the bill was read again. Only an answer to a waiting request (`waits` changes) starts it anew, and only while nobody
 *  has touched it; a touched one keeps everything typed and gets a line when the amount is another one.
 *  The line stays: nothing here can tell that the typed amount was corrected. */
export function redrawn(d: Drawn, waits: string, payable: number, touched: boolean): Drawn {
  if (d.waits === waits && d.payable === payable) return d;
  const answered = d.waits !== waits && d.payable !== payable;
  return { waits, payable, n: answered && !touched ? d.n + 1 : d.n, note: d.note || (answered && touched) };
}

/** The answer the sheet still shows. A refusal about the balance (`at`: the bill at the press) is over once the bill is another one; every other answer stays. */
export const standing = <T extends { at?: string }>(s: T, at: string): T | Record<string, never> => (s.at && s.at !== at ? {} : s);

/** TenderSheet holds the amount of its first drawing. A lost entry is a fault, so a key alone would not do. */
export function KeepTyped({ waits, payable, children }: { /** the lines whose discount waits */ waits: string; payable: number; children: React.ReactNode }) {
  const [touched, setTouched] = useState(false);
  const [d, setD] = useState<Drawn>({ waits, payable, n: 0, note: false });
  const now = redrawn(d, waits, payable, touched);
  if (now !== d) setD(now);
  const touch = () => setTouched(true);
  return (
    <div className="grid min-w-0 content-start gap-4 empty:hidden" onInputCapture={touch} onClickCapture={touch} onKeyDownCapture={(e) => { if (e.key !== "Tab") touch(); }}>
      {now.note && payable > 0 && <Notice tone="todo" role="status">{`Sekarang bisa dibayar ${rp(payable)}. Isian Anda tetap. Sesuaikan jumlahnya sebelum menerima uang.`}</Notice>}
      <Fragment key={now.n}>{children}</Fragment>
    </div>
  );
}
