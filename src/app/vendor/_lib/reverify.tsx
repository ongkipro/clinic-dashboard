"use client";
// The second factor again, without signing out: a dialog for a write (step-up.ts) and the same form on the page that could not be opened. The code goes
// to Better Auth on this surface, which counts wrong codes with the ones of the sign-in and renews the time of this session (src/auth/server.ts).
import { useEffect, useRef, useState } from "react";
import { VerifyForm } from "../../(auth)/verifikasi/verify-form";
import { onStepUp, SESSION_HEADER } from "./step-up";
import { Button } from "../../../components/ui/button";
import { SECTION_H2 } from "../../../components/ui/form-styles";

const BASE = "/vendor/api/auth";
const RENEW = "/vendor/masuk/autentikator-baru";
const again = () => window.location.replace("/vendor/masuk");

export function ReverifyDialog({ name, session = null }: { name: string; session?: string | null }) {
  const box = useRef<HTMLDialogElement>(null);
  const waiting = useRef<{ answer: Promise<boolean>; done: (ok: boolean) => void } | null>(null);
  const [open, setOpen] = useState(false);
  const close = (ok: boolean) => {
    waiting.current?.done(ok);
    waiting.current = null;
    box.current?.close();
    setOpen(false);
  };
  useEffect(() => {
    const off = onStepUp(() => {
      if (waiting.current) return waiting.current.answer; // two writes at once: one question
      let done: (ok: boolean) => void = () => {};
      const answer = new Promise<boolean>((r) => { done = r; });
      waiting.current = { answer, done };
      setOpen(true);
      box.current?.showModal();
      return answer;
    }, session);
    // Left with Back while it asked: the waiting write ends without a code, or its form would wait for ever. The page is kept hidden
    // (cacheComponents) and comes back with its dialog, so the dialog closes too: an open one cannot be shown again.
    const el = box.current;
    return () => {
      off();
      waiting.current?.done(false);
      waiting.current = null;
      el?.close();
      setOpen(false);
    };
  }, [session]);
  return (
    <dialog ref={box} aria-labelledby="kode-lagi" onClose={(e) => { if (waiting.current && !e.currentTarget.open) close(false); }}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-6 text-foreground shadow-xl backdrop:bg-foreground/30">
      {open && (
        <div className="grid min-w-0 gap-4">
          <div className="grid gap-1">
            <h2 id="kode-lagi" className={SECTION_H2}>Masukkan kode autentikator</h2>
            <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Untuk ${name}. Sudah lebih dari 10 menit sejak kode terakhir. Isian Anda tetap ada.`}</p>
          </div>
          <VerifyForm again renew={RENEW} base={BASE} headers={session ? { [SESSION_HEADER]: session } : undefined} prefix="lagi-" onDone={() => close(true)} onOver={again} />
          <Button type="button" variant="outline" className="justify-self-start" onClick={() => close(false)}>Batal</Button>
        </div>
      )}
    </dialog>
  );
}

/** On a page that was not opened because the code is too old. */
export function ReverifyHere({ session }: { session: string | null }) {
  return <VerifyForm again renew={RENEW} base={BASE} headers={session ? { [SESSION_HEADER]: session } : undefined} onDone={() => window.location.reload()} onOver={again} />;
}
