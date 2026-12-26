"use client";
// The sheet of a short form with an idempotency key: Buat Batch, Tetapkan Target, Catat Biaya, Tambah Depot and the like.
import { Ellipsis } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./button";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle, DrawerTrigger } from "./drawer";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu";
import { FormNotice } from "./form-notice";
import { SubmitButton } from "./submit-button";

type SheetAnswer = { ok?: string; error?: string; n?: number };
// A short form in a sheet. The key lives here, outside the sheet's content, so Tutup always closes and reopening keeps the key: after an
// unknown outcome (n unchanged) a second press replays instead of posting again (HYG-AUDIT-96). A new answer (n) draws a fresh key. A
// saved answer closes the sheet and stays beside the button. `fresh`: the answer came after this opening (an old refusal need not return).
// over: nothing more to send here (the entry has its correction): the button goes, the answer of the last one stays.
// menu: in a row, a step seldom taken waits behind the "..." (this is its name for a screen reader) instead of standing as a button on every line.
// openOnHash: another page links to this one task (`/keuangan/mutasi#setoran`), so arriving with that hash opens the sheet.
export function FormSheet({ label, note, button, buttonLabel, icon, prominent, openOnHash, over, menu, answer, children }: {
  label: string; note: string; button?: string; buttonLabel?: string; icon?: React.ReactNode; prominent?: boolean; openOnHash?: string; over?: boolean; menu?: string; answer: SheetAnswer;
  children: (key: React.ReactNode, fresh: boolean) => React.ReactNode;
}) {
  const n = answer.n ?? 0;
  const more = useRef<HTMLButtonElement>(null); // the menu item that opened the sheet is gone when it closes, so the focus goes back to its menu
  const [open, setOpen] = useState(false);
  const [before, setBefore] = useState(answer);
  const [key, setKey] = useState(() => ({ n, id: crypto.randomUUID() }));
  if (key.n !== n) {
    setKey({ n, id: crypto.randomUUID() });
    if (answer.ok) setOpen(false);
  }
  useEffect(() => {
    if (!openOnHash || window.location.hash !== `#${openOnHash}`) return;
    const t = setTimeout(() => setOpen(true));
    return () => clearTimeout(t);
  }, [openOnHash]);
  if (over) return answer.ok ? <FormNotice answer={answer} className="order-last basis-full" /> : null;
  return (
    <>
      {/* under the buttons it stands with, on a line of its own: several sheets share one row in a page head */}
      {!open && answer.ok && <FormNotice answer={answer} className="order-last basis-full" />}
      <Drawer open={open} onOpenChange={(o) => { if (o) setBefore(answer); setOpen(o); }}>
        {/* button: a shorter visible text than the sheet title (the full name stays in the accessible name, buttonLabel). The page's main
            action (prominent) takes the width its slot gives it, as the other main actions on a phone. */}
        {menu ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button ref={more} type="button" variant="ghost" size="icon-sm" aria-label={menu}><Ellipsis aria-hidden="true" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-40">
              <DropdownMenuItem aria-label={buttonLabel} onSelect={() => { setBefore(answer); setOpen(true); }}>{icon}{button ?? label}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : <DrawerTrigger asChild>
          <Button type="button" variant={prominent ? "default" : "outline"} aria-label={buttonLabel} className={prominent ? undefined : "justify-self-start min-[700px]:whitespace-nowrap"}>{icon}{button ?? label}</Button>
        </DrawerTrigger>}
        <DrawerContent onCloseAutoFocus={menu ? (e) => { e.preventDefault(); more.current?.focus(); } : undefined}>
          <DrawerHeader className="mx-auto w-full max-w-3xl">
            <DrawerTitle>{label}</DrawerTitle>
            <DrawerDescription>{note}</DrawerDescription>
          </DrawerHeader>
          <div data-slot="sheet-body" className="mx-auto grid max-h-[60vh] w-full max-w-3xl min-w-0 overflow-y-auto px-4 pb-4 has-data-[slot=sheet-foot]:pb-0">
            {children(<input type="hidden" name="key" value={key.id} />, answer !== before)}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
// The foot of every sheet: it stays in view while a long form scrolls under it, so where to save is never a question. In a FormSheet, or as the last
// part of a form inside a box that scrolls with 16 px at its sides. Without `save` (nothing can be saved here) only the way out stands there.
// `children` stand in the place of the save button: a ConfirmSubmit.
export const SheetButtons = ({ save, children }: { save?: string; children?: React.ReactNode }) => (
  <DrawerFooter data-slot="sheet-foot" className="sticky bottom-0 z-[2] -mx-4 border-t border-border bg-popover">
    {save ? <SubmitButton size="lg">{save}</SubmitButton> : children}
    <DrawerClose asChild><Button type="button" variant="outline">Tutup</Button></DrawerClose>
  </DrawerFooter>
);
