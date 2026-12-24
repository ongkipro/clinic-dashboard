"use client";
// Hari Ini forms (UX-6, PR-7, T-047): Pasien Datang (enabled from two hours before the appointment) and
// Tutup Kunjungan (a confirm step before closing; when blocked it stands disabled in the "..." with the blocker named). Every write form posts its
// rendered context (HYG-009 B2-1) and a per-mount idempotency key (a retry replays; a remount after an answer
// gets a new key). Refresh re-renders the board every 30 s (19:39 "Papan Klinik (live)"; same pattern as the
// queue display).
import { CircleCheckBig, Ellipsis } from "lucide-react";
import { useActionState, useRef, useState, useTransition } from "react";
import { ContextFields } from "../../../components/context-fields";
import { HeaderAnchor, type HeaderLink } from "../../../components/templates/header-menu";
import { rowName, useWorked } from "../../../components/templates/worked-row";
import { useAnnounce } from "../../../components/ui/announcer";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "../../../components/ui/alert-dialog";
import { Button } from "../../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../components/ui/dropdown-menu";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { ClosingOpen } from "../../../modules/visits/visits";
import { checkInAction, closeVisitAction, closingOpenAction, type VisitState } from "./actions";
import { ClosingNote } from "./closing-note";
import { FormNotice } from "../../../components/ui/form-notice";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// The board is a server render: refresh it while it is visible (a check-in in another tab shows up without a reload).
// Every refresh carries PASSIVE_COOKIE, so an unattended screen still idle-locks (IAM-7 120 s, SET-35); real input is
// reported by the clinic shell when it happens (components/shell/activity.tsx). The cookie is cleared when the refresh settles.
export { WorklistRefresh as Refresh } from "../../../components/ui/worklist-refresh";

// `ready`: from two hours before the appointment; the row says from when (`${id}-from`). The row keeps its place with the answer
// (templates/worked-row.tsx), so the success is only read aloud.
export function CheckIn({ ctx, id, label, ready, missing = [] }: { ctx: RenderedContext; id: string; label: string; ready: boolean; missing?: readonly string[] }) {
  const announce = useAnnounce();
  const worked = useWorked();
  const [s, act, pending] = useActionState<VisitState, FormData>(async (prev, f) => {
    const r = await checkInAction(prev, f);
    if (r.ok) {
      worked("Tercatat");
      announce(`${label} dicatat datang.${missing.length > 0 ? ` Data belum lengkap: ${missing.join(", ")}. Tanyakan sekarang.` : ""}`);
    }
    return r;
  }, {});
  return (
    <div className="grid min-w-0 content-start justify-items-end gap-1">
      <form action={act} aria-label={`Pasien datang ${label}`}>
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="id" value={id} />
        <Button type="submit" variant="secondary" size="sm" disabled={!ready} aria-disabled={pending || !ready} aria-describedby={ready ? undefined : `${id}-from`}>{pending ? "Mencatat…" : "Pasien Datang"}</Button>
      </form>
      <FormNotice answer={s} />
    </div>
  );
}

// The question of Tutup Kunjungan (a terminal step): `open` asks it, `question` is drawn beside the control that opens it, `back` has the
// focus again after Batal.
function useClosing({ ctx, id, label, back }: { ctx: RenderedContext; id: string; label: string; back: React.RefObject<HTMLButtonElement | null> }) {
  const announce = useAnnounce();
  const worked = useWorked();
  const [ask, setAsk] = useState(false);
  const [s, act, pending] = useActionState<VisitState, FormData>(async (prev, f) => {
    const r = await closeVisitAction(prev, f);
    if (r.ok) {
      setAsk(false);
      worked("Ditutup");
      announce(`Kunjungan ${label} ditutup.`);
    }
    return r;
  }, {});
  // Rule 111: read when the question opens, so it is true then and the board needs no extra column. undefined: not read yet.
  const [left, setLeft] = useState<ClosingOpen | null>();
  const [reading, read] = useTransition();
  const open = () => {
    setAsk(true);
    read(async () => setLeft(await closingOpenAction(id).catch(() => null)));
  };
  const question = (
    <AlertDialog open={ask} onOpenChange={setAsk}>
      <AlertDialogContent onCloseAutoFocus={() => (s.ok && rowName(back.current) || back.current)?.focus()}>
        <form action={act} aria-label={`Tutup kunjungan ${label}`} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="id" value={id} />
          <AlertDialogHeader>
            <AlertDialogTitle>{`Tutup kunjungan ${label}?`}</AlertDialogTitle>
            <AlertDialogDescription>Kunjungan yang ditutup tidak bisa dibuka lagi.</AlertDialogDescription>
          </AlertDialogHeader>
          <ClosingNote reading={reading} open={left} />
          <FormNotice answer={s} />
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            {/* held for the moment of the check, so nobody confirms before the warning is there; a failed check lets go of it */}
            <Button type="submit" disabled={reading} aria-disabled={pending || reading}>{pending ? "Menutup…" : "Tutup Kunjungan"}</Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { open, question };
}

// Tutup Kunjungan as the step of a row, or of the cashier's card (kasir/visit-next-card.tsx). It is only drawn when nothing blocks it.
export function CloseVisit({ ctx, id, label }: { ctx: RenderedContext; id: string; label: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const { open, question } = useClosing({ ctx, id, label, back: button });
  return (
    <>
      <Button type="button" variant="outline" size="sm" ref={button} onClick={open}>Tutup Kunjungan</Button>
      {question}
    </>
  );
}

// The "..." of an open visit: its pages, and Tutup Kunjungan when that is not the step of the row. A blocked one stays there with its reason.
export function VisitMenu({ ctx, id, label, links, close }: { ctx: RenderedContext; id: string; label: string; links: readonly HeaderLink[]; close: "step" | { blocker: string | null } }) {
  const button = useRef<HTMLButtonElement>(null);
  const { open, question } = useClosing({ ctx, id, label, back: button });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={button} variant="ghost" size="icon-sm" aria-label={`Tindakan lain untuk ${label}`}><Ellipsis aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-48 max-w-[min(20rem,calc(100vw-2rem))]">
          {links.map((l) => <DropdownMenuItem key={l.href} asChild><HeaderAnchor link={l} className="no-underline" /></DropdownMenuItem>)}
          {close !== "step" && (
            <>
              <DropdownMenuItem disabled={close.blocker !== null} onSelect={open}><CircleCheckBig aria-hidden="true" />Tutup Kunjungan</DropdownMenuItem>
              {close.blocker && <p className="m-0 px-2 pb-1.5 text-xs text-muted-foreground">{`Belum bisa ditutup: ${close.blocker.toLowerCase()}.`}</p>}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {question}
    </>
  );
}
