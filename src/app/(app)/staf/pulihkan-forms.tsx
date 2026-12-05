"use client";
// Pulihkan Akses (IAM-15) on the staff detail, Owner only: issue a one-time recovery link after an in-person identity check and a TOTP
// step-up, or cancel the open one. The link shows once, in this answer; it is handed over in person.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle, DrawerTrigger } from "../../../components/ui/drawer";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import type { RenderedContext } from "../../../modules/org/context/context";
import { ConfirmSubmit } from "../kasir/confirm";
import { cancelRecoveryAction, issueRecoveryAction, type RecoveryState } from "./pulihkan-actions";

function Message({ state }: { state: RecoveryState }) {
  if (state.error) return <p role="alert" className="m-0 text-[var(--danger)]">{state.error}</p>;
  if (state.ok) return <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{state.ok}</p>;
  return null;
}

// Minted per mount, remounted when n moves (every known answer); an unknown outcome keeps n, so a retry replays (kasir retry.ts).
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

const field = "grid min-w-0 gap-1.5";

export function IssueRecovery({ staffId, name, ctx }: { staffId: string; name: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<RecoveryState, FormData>(issueRecoveryAction, {});
  const [copied, setCopied] = useState(false);
  return (
    <Drawer>
      <DrawerTrigger asChild>
        <Button variant="secondary" className="justify-self-start">Pulihkan Akses</Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Pulihkan Akses</DrawerTitle>
          <DrawerDescription>
            Untuk {name} yang lupa kata sandi atau kehilangan aplikasi autentikator. Tautan pemulihan mengganti kata sandi, menghapus
            autentikator lama dan kode cadangan, lalu mengakhiri semua sesinya.
          </DrawerDescription>
        </DrawerHeader>
        <form action={action} className="grid max-h-[60vh] gap-4 overflow-y-auto px-4">
          <input type="hidden" name="staff" value={staffId} />
          <ContextFields ctx={ctx} />
          <Key key={`k${state.n ?? 0}`} />
          {state.link ? (
            <div className="grid gap-2">
              <Message state={state} />
              <p className="m-0 text-[0.94rem] text-[var(--label-2)]">
                Berikan tautan ini langsung kepada {name}, misalnya dibuka di perangkatnya saat bertemu. Jangan dikirim ke grup.
              </p>
              <input className={`${FIELD_INPUT} font-mono text-[0.82rem]`} readOnly value={state.link} aria-label="Tautan pemulihan" />
              <Button type="button" variant="secondary" onClick={async () => { await navigator.clipboard.writeText(state.link!); setCopied(true); }}>
                {copied ? "Tautan disalin" : "Salin Tautan"}
              </Button>
            </div>
          ) : (
            <>
              <label className="flex min-h-[var(--target)] items-start gap-3">
                <input type="checkbox" name="identity_checked" value="ya" required className="mt-0.5 size-5 shrink-0" />
                <span>Saya sudah memeriksa identitas {name} secara langsung (bertemu orangnya dan mencocokkan kartu identitas).</span>
              </label>
              <label className={field}>
                <span className="font-semibold">Catatan pemeriksaan identitas</span>
                <textarea name="note" rows={2} required minLength={10} maxLength={300} className={`${FIELD_INPUT} py-2`}
                  placeholder="Contoh: bertemu langsung di cabang, KTP dicocokkan" />
              </label>
              <label className={field}>
                <span className="font-semibold">Kode autentikator Anda</span>
                <FormInput name="totp_code" lock="digits" maxLength={6} autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="6 digit"
                  className="max-w-48 tabular-nums" />
                <span className="text-sm text-[var(--label-2)]">Dari aplikasi autentikator di ponsel Anda (verifikasi ulang).</span>
              </label>
              <Message state={state} />
            </>
          )}
          <DrawerFooter className="px-0">
            {!state.link && (
              <ConfirmSubmit key={state.n ?? 0} label="Buat Tautan Pemulihan" variant="default" pending={pending}
                ask={`Buat tautan pemulihan untuk ${name}? Semua sesinya berakhir saat tautan dipakai, dan tautan hanya tampil sekali.`} />
            )}
            <DrawerClose asChild>
              <Button variant="plain" type="button">Tutup</Button>
            </DrawerClose>
          </DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>
  );
}

export function CancelRecovery({ grantId, staffId, until, ctx }: { grantId: string; staffId: string; until: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<RecoveryState, FormData>(cancelRecoveryAction, {});
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="grant" value={grantId} />
      <input type="hidden" name="staff" value={staffId} />
      <ContextFields ctx={ctx} />
      <Key key={`k${state.n ?? 0}`} />
      <p className="m-0">Ada tautan pemulihan yang berlaku sampai {until}.</p>
      <ConfirmSubmit key={state.n ?? 0} label="Batalkan Tautan" variant="plain" pending={pending}
        ask="Batalkan tautan pemulihan? Tautan itu tidak bisa dipakai lagi; untuk memulihkan akses perlu tautan baru." />
      <Message state={state} />
    </form>
  );
}
