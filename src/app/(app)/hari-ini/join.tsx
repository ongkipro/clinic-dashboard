"use client";
// Gabungkan ke kunjungan ini (0368): the patient of an appointment of today is here already. One question, then the appointment belongs to that
// visit: no second queue number. Used on Hari Ini (the arrival's row and the opened visit) and on the appointment's page.
import { useActionState, useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "../../../components/ui/alert-dialog";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button } from "../../../components/ui/button";
import { FormNotice } from "../../../components/ui/form-notice";
import { Key } from "../../../components/ui/form-key";
import type { RenderedContext } from "../../../modules/org/context/context";
import { joinVisitAction, type VisitState } from "./actions";

/** `what`: the service and its time; `came`: when the patient of the visit came; `open`: false when that visit is closed. */
export function JoinVisit({ ctx, visit, appointment, name, what, came, open, deposit }: {
  ctx: RenderedContext; visit: string; appointment: string; name: string; what: string; came: string; open: boolean; deposit: boolean;
}) {
  const announce = useAnnounce();
  const button = useRef<HTMLButtonElement>(null);
  const [ask, setAsk] = useState(false);
  const [s, act, pending] = useActionState<VisitState, FormData>(async (prev, f) => {
    const r = await joinVisitAction(prev, f);
    if (r.ok) {
      setAsk(false);
      announce(`${what} digabung ke kunjungan ${name}.`);
    }
    return r;
  }, {});
  return (
    <>
      <Button type="button" variant="secondary" size="sm" ref={button} onClick={() => setAsk(true)}>Gabungkan<span className="sr-only">{` ${what} ke kunjungan ${name}`}</span></Button>
      <AlertDialog open={ask} onOpenChange={setAsk}>
        <AlertDialogContent onCloseAutoFocus={() => button.current?.focus()}>
          <form action={act} aria-label={`Gabungkan ${what}`} className="grid min-w-0 gap-4">
            <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="id" value={appointment} /><input type="hidden" name="visit" value={visit} />
            <AlertDialogHeader>
              <AlertDialogTitle>Gabungkan ke kunjungan ini?</AlertDialogTitle>
              <AlertDialogDescription>
                {`${what} dicatat datang dalam kunjungan ${name} yang datang ${came}${open ? ". Nomor antreannya tetap satu." : " dan sudah ditutup."}${deposit ? " DP janji ini masuk saldo pasien dan bisa dipakai untuk membayar." : ""}`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <FormNotice answer={s} />
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <Button type="submit" aria-disabled={pending}>{pending ? "Menggabungkan…" : "Gabungkan"}</Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
