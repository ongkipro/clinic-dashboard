"use client";
// Batalkan Kedatangan (0667): undo a check-in made on the wrong row or before the patient arrived.
// Closes the untouched same-day visit with a reason and returns any booked/confirmed appointment to Belum datang.
import { startTransition, useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { rowName, useWorked } from "../../../components/templates/worked-row";
import { useAnnounce } from "../../../components/ui/announcer";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "../../../components/ui/alert-dialog";
import { Button } from "../../../components/ui/button";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import type { RenderedContext } from "../../../modules/org/context/context";
import { cancelArrivalAction, type VisitState } from "./actions";

const REASONS = [
  ["wrong_patient", "Salah pasien"],
  ["not_here", "Pasien belum datang"],
  ["other", "Alasan lain"],
] as const;

export function useCancelArrival({ ctx, id, label, back }: { ctx: RenderedContext; id: string; label: string; back: () => HTMLElement | null }) {
  const announce = useAnnounce();
  const worked = useWorked();
  const [ask, setAsk] = useState(false);
  const [reason, setReason] = useState("");
  const [s, act, pending] = useActionState<VisitState, FormData>(async (prev, f) => {
    const r = await cancelArrivalAction(prev, f);
    if (r.ok) {
      setAsk(false);
      setReason("");
      worked("Dibatalkan");
      announce(`Kedatangan ${label} dibatalkan.`);
    }
    return r;
  }, {});
  const open = () => {
    setReason("");
    setAsk(true);
  };
  // Sent from onSubmit: a form action would clear the picked reason on the screen after a refusal.
  const question = (
    <AlertDialog open={ask} onOpenChange={setAsk}>
      <AlertDialogContent onCloseAutoFocus={() => {
        const el = back();
        (s.ok && rowName(el) || el)?.focus();
      }}>
        <form method="post" onSubmit={(e) => { e.preventDefault(); if (pending) return; const f = new FormData(e.currentTarget); startTransition(() => act(f)); }} aria-label={`Batalkan kedatangan ${label}`} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="id" value={id} />
          <AlertDialogHeader>
            <AlertDialogTitle>{`Batalkan kedatangan ${label}?`}</AlertDialogTitle>
            <AlertDialogDescription>Janji yang sudah dibuat sebelumnya kembali ke Belum datang. Nomor antreannya tidak dipakai lagi, dan kunjungan ini tetap tercatat sebagai dibatalkan.</AlertDialogDescription>
          </AlertDialogHeader>
          <fieldset className="m-0 grid min-w-0 gap-0.5 border-0 p-0">
            <legend className="p-0 text-sm font-medium">Kenapa dibatalkan?</legend>
            {REASONS.map(([value, text]) => (
              <label key={value} className="flex min-h-[var(--target)] min-w-0 items-center gap-2.5 text-sm">
                <input type="radio" name="reason" value={value} required checked={reason === value} onChange={() => setReason(value)} className="size-4 shrink-0 accent-primary" />
                {text}
              </label>
            ))}
          </fieldset>
          <p className="m-0 text-sm text-muted-foreground">Pasien sudah datang lalu pulang? Pilih Tutup Kunjungan di Hari Ini.</p>
          <FormNotice answer={s} />
          <AlertDialogFooter>
            <AlertDialogCancel>Kembali</AlertDialogCancel>
            <Button type="submit" variant="destructive" aria-disabled={pending}>{pending ? "Membatalkan…" : "Batalkan Kedatangan"}</Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { open, question };
}
