"use client";
// Calendar rows don't need the booking, rescheduling and cancellation forms.
import { CalendarClock, CalendarDays, CalendarX, Ellipsis, UserX } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "../../../components/ui/alert-dialog";
import { Button } from "../../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../components/ui/dropdown-menu";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import type { RenderedContext } from "../../../modules/org/context/context";
import { confirmAction, noShowAction, unansweredAction } from "./actions";
import { useSend } from "./use-send";

// Konfirmasi on a row of Booking Online Masuk: the row leaves the list, so the page says what happened.
// `day`: the list Besok of that day, to go back to; without it Booking Online Masuk.
export function RowConfirm({ ctx, id, branch, label, day }: { ctx: RenderedContext; id: string; branch: string; label: string; day?: string }) {
  const { s, pending, n, act, onSubmit } = useSend(confirmAction);
  return (
    <form action={act} onSubmit={onSubmit} aria-label={`Konfirmasi ${label}`} className="grid min-w-0 justify-items-end gap-1">
      <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="id" value={id} /><input type="hidden" name="cabang" value={branch} /><input type="hidden" name="page" value={day ? "besok" : "online"} />{day && <input type="hidden" name="dari" value={day} />}
      <Button type="submit" variant="outline" size="sm" aria-disabled={pending}>Konfirmasi<span className="sr-only">{` ${label}`}</span></Button>
      <FormNotice answer={s} />
    </form>
  );
}
// Tidak Diangkat: a call before the appointment that nobody answered. `seen`: the calls this row shows.
export function RowUnanswered({ ctx, id, label, seen }: { ctx: RenderedContext; id: string; label: string; seen: number }) {
  const { s, pending, n, act, onSubmit } = useSend(unansweredAction);
  return (
    <form action={act} onSubmit={onSubmit} aria-label={`Tidak diangkat ${label}`} className="grid min-w-0 justify-items-end gap-1">
      <ContextFields ctx={ctx} /><Key key={n} /><input type="hidden" name="id" value={id} /><input type="hidden" name="seen" value={seen} />
      <Button type="submit" variant="ghost" size="sm" aria-disabled={pending}>Tidak Diangkat<span className="sr-only">{` ${label}`}</span></Button>
      {s.error ? <FormNotice answer={s} /> : <span role="status" className="sr-only">{s.ok}</span>}
    </form>
  );
}

// The changes of an appointment on its calendar row: Konfirmasi is the row's button; the "..." menu holds the rest. Tandai Tidak Datang asks
// first and is made here; Ubah Jadwal and Batalkan open the appointment's page, which shows what happens to the DP first. `children`: the
// row's own button (Buka), for a row with nothing to confirm.
export function RowChanges({ ctx, id, state, label, noShowReady, noShowLabel, ask, children }: {
  ctx: RenderedContext; id: string; state: string; label: string; noShowReady: boolean; noShowLabel: string; ask: string; children: React.ReactNode;
}) {
  const c = useSend(confirmAction);
  const x = useSend(noShowAction);
  const [asking, setAsking] = useState(false);
  const more = useRef<HTMLButtonElement>(null); // a dialog opened from the menu gives the focus back to it
  if (state !== "booked" && state !== "confirmed") return children;
  const of = <span className="sr-only">{` ${label}`}</span>;
  return (
    <div className="grid min-w-0 justify-items-end gap-2">
      {/* its own width: in a table the column makes room for it, and it never lies over the state beside it */}
      <div className="flex w-max items-center justify-end gap-2">
        {state === "booked" ? (
          <form action={c.act} onSubmit={c.onSubmit} aria-label={`Konfirmasi ${label}`}>
            <ContextFields ctx={ctx} /><Key key={c.n} /><input type="hidden" name="id" value={id} />
            <Button type="submit" variant="outline" size="sm" aria-disabled={c.pending}>Konfirmasi</Button>
          </form>
        ) : children}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={more} variant="ghost" size="icon-sm" aria-label={`Aksi lain untuk ${label}`}><Ellipsis aria-hidden="true" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-48 max-w-[min(20rem,calc(100vw-2rem))]">
            {/* a confirmed row has Buka beside this menu */}
            {state === "booked" && <DropdownMenuItem asChild><Link href={`/jadwal/${id}`} className="no-underline"><CalendarDays aria-hidden="true" />Buka Janji{of}</Link></DropdownMenuItem>}
            <DropdownMenuItem asChild><Link href={`/jadwal/${id}?aksi=ubah`} className="no-underline"><CalendarClock aria-hidden="true" />Ubah Jadwal{of}</Link></DropdownMenuItem>
            <DropdownMenuItem disabled={!noShowReady} onSelect={() => setAsking(true)}><UserX aria-hidden="true" />Tandai Tidak Datang</DropdownMenuItem>
            {!noShowReady && <p className={`${FIELD_HINT} px-2 pb-1.5`}>{`Tidak Datang tersedia mulai ${noShowLabel}.`}</p>}
            <DropdownMenuItem asChild variant="destructive"><Link href={`/jadwal/${id}?aksi=batal`} className="no-underline"><CalendarX aria-hidden="true" />Batalkan{of}</Link></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <FormNotice answer={c.s} />
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent onCloseAutoFocus={() => more.current?.focus()}>
          <form action={x.act} onSubmit={x.onSubmit} aria-label={`Tidak datang ${label}`} className="grid min-w-0 gap-4">
            <ContextFields ctx={ctx} /><Key key={x.n} /><input type="hidden" name="id" value={id} />
            <AlertDialogHeader>
              <AlertDialogTitle>Tandai Tidak Datang</AlertDialogTitle>
              <AlertDialogDescription>{ask}</AlertDialogDescription>
            </AlertDialogHeader>
            <FormNotice answer={x.s} />
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <Button type="submit" variant="destructive" aria-disabled={x.pending}>{x.pending ? "Menyimpan…" : "Ya, Tandai Tidak Datang"}</Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
