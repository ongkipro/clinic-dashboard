"use client";
// The sheet of a short form with an idempotency key: Buat Batch, Tetapkan Target, Catat Biaya, Tambah Depot and the like.
import { useEffect, useState } from "react";
import { Button } from "./button";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle, DrawerTrigger } from "./drawer";
import { FormNotice } from "./form-notice";
import { SubmitButton } from "./submit-button";

type SheetAnswer = { ok?: string; error?: string; n?: number };
// A short form in a sheet. The key lives here, outside the sheet's content, so Tutup always closes and reopening keeps the key: after an
// unknown outcome (n unchanged) a second press replays instead of posting again (HYG-AUDIT-96). A new answer (n) draws a fresh key. A
// saved answer closes the sheet and stays beside the button. `fresh`: the answer came after this opening (an old refusal need not return).
// openOnHash: another page links to this one task (`/keuangan/mutasi#setoran`), so arriving with that hash opens the sheet.
export function FormSheet({ label, note, button, buttonLabel, icon, prominent, openOnHash, answer, children }: {
  label: string; note: string; button?: string; buttonLabel?: string; icon?: React.ReactNode; prominent?: boolean; openOnHash?: string; answer: SheetAnswer;
  children: (key: React.ReactNode, fresh: boolean) => React.ReactNode;
}) {
  const n = answer.n ?? 0;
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
  return (
    <>
      {/* under the buttons it stands with, on a line of its own: several sheets share one row in a page head */}
      {!open && answer.ok && <FormNotice answer={answer} className="order-last basis-full" />}
      <Drawer open={open} onOpenChange={(o) => { if (o) setBefore(answer); setOpen(o); }}>
        {/* button: a shorter visible text than the sheet title (the full name stays in the accessible name, buttonLabel). The page's main
            action (prominent) takes the width its slot gives it, as the other main actions on a phone. */}
        <DrawerTrigger asChild>
          <Button type="button" variant={prominent ? "default" : "outline"} aria-label={buttonLabel} className={prominent ? undefined : "justify-self-start min-[700px]:whitespace-nowrap"}>{icon}{button ?? label}</Button>
        </DrawerTrigger>
        <DrawerContent>
          <DrawerHeader className="mx-auto w-full max-w-3xl">
            <DrawerTitle>{label}</DrawerTitle>
            <DrawerDescription>{note}</DrawerDescription>
          </DrawerHeader>
          <div className="mx-auto grid max-h-[60vh] w-full max-w-3xl min-w-0 overflow-y-auto px-4 pb-4">
            {children(<input type="hidden" name="key" value={key.id} />, answer !== before)}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
export const SheetButtons = ({ save }: { save: string }) => (
  <DrawerFooter className="px-0 pb-0">
    <SubmitButton size="lg">{save}</SubmitButton>
    <DrawerClose asChild><Button type="button" variant="outline">Tutup</Button></DrawerClose>
  </DrawerFooter>
);
