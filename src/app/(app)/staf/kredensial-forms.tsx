"use client";
// Kredensial forms (UX-3, PR-73; T-050): Verifikasi / Tolak and Tangguhkan / Cabut on each credential. Every form carries a fresh idempotency
// key and the rendered context. Tambah, Perpanjang and Periksa Sendiri have their own pages ([id]/kredensial/forms.tsx).
import { Paperclip } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { useAnnounce } from "../../../components/ui/announcer";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FileInput } from "../../../components/ui/file-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import type { RenderedContext } from "../../../modules/org/context/context";
import { addPermitFileAction, type CredentialActionState, decideCredentialAction, endCredentialAction } from "./kredensial-actions";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { Key } from "../../../components/ui/form-key";

const field = "grid min-w-0 gap-1.5";
const input = FIELD_INPUT;

// The page remounts these forms after a decision, so a refusal is the only answer after which React would empty the reason.
const stay = (e: React.FormEvent) => e.preventDefault();

// Each form leaves the page with its own success (the permit is no longer waiting, or no longer valid), so that answer is said in the live
// region of /staf/[id]; only a refusal shows beside the form.
function useSaidAbove(run: (p: CredentialActionState, f: FormData) => Promise<CredentialActionState>) {
  const announce = useAnnounce();
  return useActionState<CredentialActionState, FormData>(async (p, f) => {
    const r = await run(p, f);
    if (r.ok) announce(r.ok);
    return r;
  }, {});
}

// The public register of the Konsil Kesehatan Indonesia, opened by the person who checks: it knows the STR, never the SIP (question 11).
export function CheckStr() {
  return (
    <p className="m-0 max-w-prose text-sm text-muted-foreground">
      <a href="https://kki.go.id/ceknamednakes/form" target="_blank" rel="noreferrer" className="font-medium text-primary underline underline-offset-2">Cek STR di situs KKI</a>
      {" (tab baru). Situs ini hanya menunjukkan STR. Cocokkan SIP dengan suratnya: nama, alamat klinik, dan masa berlaku."}
    </p>
  );
}

// A permit recorded without its paper: added while it still waits, so nobody attaches one after it was checked.
export function AddPermitFile({ id, staffId, name, ctx }: { id: string; staffId: string; name: string; ctx: RenderedContext }) {
  const [state, action] = useSaidAbove(addPermitFileAction);
  return (
    <FormSheet label="Tambah Berkas" buttonLabel={`Tambah berkas ${name}`} icon={<Paperclip aria-hidden="true" />} note={`Foto atau berkas ${name}, untuk dicocokkan oleh yang memeriksa.`} answer={state}>
      {(key) => (
        <form action={action} onReset={stay} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />
          {key}
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="staff_id" value={staffId} />
          <Field label="Foto atau berkas izin" help="PDF, PNG atau JPEG, paling besar 5 MB. Tidak bisa diganti setelah disimpan.">
            {(c) => <FileInput {...c} name="file" accept="application/pdf,image/png,image/jpeg" required />}
          </Field>
          {state.error && <FormNotice answer={state} />}
          <SheetButtons save="Simpan Berkas" />
        </form>
      )}
    </FormSheet>
  );
}

export function DecideCredential({ id, staffId, ctx }: { id: string; staffId: string; ctx: RenderedContext }) {
  const [state, action, pending] = useSaidAbove(decideCredentialAction);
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
            <input className={input} name="reason" autoFocus required minLength={3} maxLength={500} placeholder="Tulis alasan penolakan" />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" name="verdict" value="rejected" variant="destructive" aria-disabled={pending}>Tolak Kredensial</Button>
            <Button type="button" variant="outline" onClick={() => setRejecting(false)}>Batal</Button>
          </div>
        </>
      ) : (
        <><CheckStr /><div className="flex flex-wrap gap-2">
          <Button type="submit" name="verdict" value="verified" aria-disabled={pending}>Verifikasi</Button>
          <Button type="button" variant="ghost" autoFocus={rejecting === false} onClick={() => setRejecting(true)}>Tolak</Button>
        </div></>
      )}
      <FormNotice answer={state} />
    </form>
  );
}

export function EndCredential({ id, staffId, canSuspend, ctx }: { id: string; staffId: string; canSuspend: boolean; ctx: RenderedContext }) {
  const [state, action, pending] = useSaidAbove(endCredentialAction);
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
          ? "Izin yang ditangguhkan langsung tidak berlaku. Untuk memakainya lagi, catat sebagai izin baru, lalu minta diperiksa."
          : "Izin yang dicabut tidak bisa dipulihkan."}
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
