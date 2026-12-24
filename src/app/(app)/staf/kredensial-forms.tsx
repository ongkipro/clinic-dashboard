"use client";
// Kredensial forms (UX-3, PR-73; T-050): Verifikasi / Tolak and Tangguhkan / Cabut on each credential. Every form carries a fresh idempotency
// key and the rendered context. Tambah, Perpanjang and Periksa Sendiri have their own pages ([id]/kredensial/forms.tsx).
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { FormNotice } from "../../../components/ui/form-notice";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type CredentialActionState, decideCredentialAction, endCredentialAction } from "./kredensial-actions";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";

const field = "grid min-w-0 gap-1.5";
const input = FIELD_INPUT;
// A fresh idempotency key per attempt (review r1 P1-2): the action bumps state.n on every answer and the
// Key remounts with it; a retry of the same submission before an answer reuses it.
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// The page remounts these forms after a decision, so a refusal is the only answer after which React would empty the reason.
const stay = (e: React.FormEvent) => e.preventDefault();

export function DecideCredential({ id, staffId, ctx }: { id: string; staffId: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<CredentialActionState, FormData>(decideCredentialAction, {});
  const [rejecting, setRejecting] = useState<boolean | null>(null); // false: closed with Batal, so focus goes back to Tolak
  return (
    <form action={action} onReset={stay} className="grid gap-2">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="staff_id" value={staffId} />
      {rejecting ? (
        <>
          <label className={field}>
            <span className={FIELD_LABEL}>Alasan penolakan</span>
            <input className={input} name="reason" autoFocus required minLength={3} maxLength={500} placeholder="Tulis alasan penolakan kredensial" />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" name="verdict" value="rejected" variant="destructive" aria-disabled={pending}>Tolak Kredensial</Button>
            <Button type="button" variant="outline" onClick={() => setRejecting(false)}>Batal</Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="verdict" value="verified" aria-disabled={pending}>Verifikasi</Button>
          <Button type="button" variant="ghost" autoFocus={rejecting === false} onClick={() => setRejecting(true)}>Tolak</Button>
        </div>
      )}
      <FormNotice answer={state} />
    </form>
  );
}

export function EndCredential({ id, staffId, canSuspend, ctx }: { id: string; staffId: string; canSuspend: boolean; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<CredentialActionState, FormData>(endCredentialAction, {});
  const [open, setOpen] = useState<"suspended" | "revoked" | null>(null);
  const [last, setLast] = useState<typeof open>(null); // the question closed with Batal: focus goes back to its button
  if (!open) {
    return (
      <div className="grid gap-2">
        <div className="-ml-4 flex flex-wrap gap-1">
          {canSuspend && <Button type="button" variant="ghost" autoFocus={last === "suspended"} onClick={() => setOpen("suspended")}>Tangguhkan</Button>}
          <Button type="button" variant="ghost" className="text-destructive" autoFocus={last === "revoked"} onClick={() => setOpen("revoked")}>Cabut</Button>
        </div>
        <FormNotice answer={state} />
      </div>
    );
  }
  return (
    <form action={action} onReset={stay} className="grid gap-2">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="staff_id" value={staffId} />
      <input type="hidden" name="state" value={open} />
      <p className="m-0 text-sm text-muted-foreground">
        {open === "suspended"
          ? "Kredensial yang ditangguhkan langsung tidak berlaku. Untuk memakai lagi, catat kredensial baru yang diverifikasi ulang."
          : "Kredensial yang dicabut tidak bisa dipulihkan."}
      </p>
      <label className={field}>
        <span className={FIELD_LABEL}>Alasan</span>
        <input className={input} name="reason" autoFocus required minLength={3} maxLength={500} placeholder="Tulis alasan penangguhan atau pencabutan" />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="destructive" aria-disabled={pending}>{open === "suspended" ? "Tangguhkan Kredensial" : "Cabut Kredensial"}</Button>
        <Button type="button" variant="outline" onClick={() => { setLast(open); setOpen(null); }}>Batal</Button>
      </div>
      <FormNotice answer={state} />
    </form>
  );
}
