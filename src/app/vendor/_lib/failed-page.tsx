"use client";
// The error state of a console page (10 State Copy Patterns: message + "Coba Lagi"), the same for every error.tsx of the console. Each page draws the
// console's shell itself (it needs the gate's user), so this stands without it, in the frame of the entry screens, with a way back to Beranda. The
// error itself is not shown.
import Link from "next/link";
import { Button, buttonVariants } from "../../../components/ui/button";
import { FailureCode } from "../../../components/ui/failure-code";
import { Notice } from "../../../components/ui/notice";
import { SentNote } from "../../../components/ui/sent-note";
import { EntryFrame } from "../../(auth)/entry-frame";
import { TersesatScene } from "./scene";

/** `said`: what could not be loaded, where the page knows it. */
export function FailedPage({ title, said, error, retry }: { title: string; said?: string; error: unknown; retry: () => void }) {
  return (
    <EntryFrame surface="vendor" scene={<TersesatScene className="block h-auto w-full" />} title={title}>
      {said ? <Notice tone="danger">{said}</Notice> : <div role="alert"><SentNote className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]" /></div>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button type="button" onClick={retry}>Coba Lagi</Button>
        <Link prefetch={false} className={`${buttonVariants({ variant: "outline" })} no-underline`} href="/vendor">Buka Beranda</Link>
      </div>
      <FailureCode error={error} />
    </EntryFrame>
  );
}
