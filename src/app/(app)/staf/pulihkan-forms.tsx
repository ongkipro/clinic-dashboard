"use client";
// Pulihkan Akses (IAM-15) on the staff detail, Owner only: issue a one-time recovery link after an in-person identity check and a TOTP
// step-up, or cancel the open one. The link shows once, in this answer; it is handed over in person.
import { KeyRound, LifeBuoy } from "lucide-react";
import { useActionState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { CopyText } from "../../../components/ui/copy-text";
import { FormNotice } from "../../../components/ui/form-notice";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle, DrawerTrigger } from "../../../components/ui/drawer";
import { SheetButtons } from "../../../components/ui/form-sheet";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { Key } from "../../../components/ui/form-key";
import type { RenderedContext } from "../../../modules/org/context/context";
import { ConfirmSubmit } from "../kasir/confirm";
import { askHelpAction, cancelRecoveryAction, issueRecoveryAction, type RecoveryState } from "./pulihkan-actions";

const field = "grid min-w-0 gap-1.5";

export function IssueRecovery({ staffId, name, ctx }: { staffId: string; name: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<RecoveryState, FormData>(issueRecoveryAction, {});
  return (
    <Drawer>
      <DrawerTrigger asChild>
        <Button variant="outline" className="justify-self-start"><KeyRound aria-hidden="true" />Pulihkan Akses</Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Pulihkan Akses</DrawerTitle>
          <DrawerDescription>
            Untuk {name} yang lupa kata sandi, kehilangan aplikasi autentikator, atau perlu email masuk baru. Tautan pemulihan mengganti kata sandi, menghapus
            autentikator lama dan kode cadangan, lalu mengakhiri semua sesinya.
          </DrawerDescription>
        </DrawerHeader>
        <form action={action} onReset={(e) => e.preventDefault()} className="grid min-h-0 gap-4 overflow-y-auto px-4">
          <input type="hidden" name="staff" value={staffId} />
          <ContextFields ctx={ctx} />
          <Key key={`k${state.n ?? 0}`} />
          {state.link ? (
            <div className="grid gap-2">
              <FormNotice answer={state} />
              <p className="m-0 text-sm text-muted-foreground">
                Berikan tautan ini langsung kepada {name}, misalnya dibuka di perangkatnya saat bertemu. Jangan dikirim ke grup.
              </p>
              <input className={`${FIELD_INPUT} font-mono pointer-fine:text-[0.82rem]`} readOnly value={state.link} aria-label="Tautan pemulihan" />
              <CopyText key={state.link} text={state.link} name="Tautan pemulihan" label="Salin Tautan" />
            </div>
          ) : (
            <>
              <label className="flex min-h-[var(--target)] items-start gap-3">
                <input type="checkbox" name="identity_checked" value="ya" required className="mt-0.5 size-5 shrink-0" />
                <span>Saya sudah memeriksa identitas {name} secara langsung (bertemu orangnya dan mencocokkan kartu identitas).</span>
              </label>
              <label className={field}>
                <span className={FIELD_LABEL}>Catatan pemeriksaan identitas</span>
                <textarea name="note" rows={2} required minLength={10} maxLength={300} className={`${FIELD_INPUT} py-2`}
                  placeholder="Contoh: bertemu langsung di cabang, KTP dicocokkan" />
              </label>
              <label className={field}>
                <span className={FIELD_LABEL}>Email masuk baru (opsional)</span>
                <input type="email" name="new_email" maxLength={254} autoComplete="off" className={FIELD_INPUT} placeholder="Contoh: staf@klinik.id" />
                <span className="text-sm text-muted-foreground">Isi hanya kalau emailnya diganti. KlinikMu tidak mengirim email: berikan tautannya langsung kepada orangnya.</span>
              </label>
              <label className={field}>
                <span className={FIELD_LABEL}>Kode autentikator Anda</span>
                <FormInput key={`c${state.n ?? 0}`} name="totp_code" lock="digitCode" maxLength={6} autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="6 digit"
                  className="max-w-48 tabular-nums" />
                <span className="text-sm text-muted-foreground">Dari aplikasi autentikator di ponsel Anda (verifikasi ulang).</span>
              </label>
              <FormNotice answer={state} />
            </>
          )}
          <SheetButtons>
            {!state.link && (
              <ConfirmSubmit key={state.n ?? 0} label="Buat Tautan Pemulihan" variant="default" pending={pending}
                ask={`Buat tautan pemulihan untuk ${name}? Semua sesinya berakhir saat tautan dipakai, dan tautan hanya tampil sekali.`} />
            )}
          </SheetButtons>
        </form>
      </DrawerContent>
    </Drawer>
  );
}

export function CancelRecovery({ grantId, staffId, until, newEmail, ctx }: { grantId: string; staffId: string; until: string; newEmail?: string | null; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<RecoveryState, FormData>(cancelRecoveryAction, {});
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="grant" value={grantId} />
      <input type="hidden" name="staff" value={staffId} />
      <ContextFields ctx={ctx} />
      <Key key={`k${state.n ?? 0}`} />
      <p className="m-0 text-sm">Ada tautan pemulihan yang berlaku sampai {until}.</p>
      {newEmail && <p className="m-0 text-sm [overflow-wrap:anywhere]">Setelah dipakai, email masuknya menjadi {newEmail}.</p>}
      <ConfirmSubmit key={state.n ?? 0} label="Batalkan Tautan" variant="outline" pending={pending}
        ask="Batalkan tautan pemulihan? Tautan itu tidak bisa dipakai lagi; untuk memulihkan akses perlu tautan baru." />
      <FormNotice answer={state} />
    </form>
  );
}

// Somebody the Owner cannot recover: KlinikMu is asked, and only told what happened. No contact is typed here; it is read from the contract.
export function AskHelp({ staffId, name, ctx }: { staffId: string; name: string; ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<RecoveryState, FormData>(askHelpAction, {});
  return (
    <Drawer>
      <DrawerTrigger asChild>
        <Button variant="outline" className="justify-self-start"><LifeBuoy aria-hidden="true" />Minta Bantuan KlinikMu</Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Minta Bantuan KlinikMu</DrawerTitle>
          <DrawerDescription>Untuk {name} yang lupa kata sandi atau kehilangan aplikasi autentikator. Aksesnya belum berubah sampai KlinikMu memeriksa orangnya.</DrawerDescription>
        </DrawerHeader>
        <form action={action} className="grid min-h-0 gap-4 overflow-y-auto px-4">
          <input type="hidden" name="staff" value={staffId} />
          <ContextFields ctx={ctx} />
          <Key key={`k${state.n ?? 0}`} />
          <label className={field}>
            <span className={FIELD_LABEL}>Apa yang terjadi</span>
            <textarea name="note" rows={3} required minLength={10} maxLength={300} className={`${FIELD_INPUT} py-2`} placeholder="Contoh: ponselnya hilang dan kode cadangannya tidak disimpan" />
          </label>
          <FormNotice answer={state} />
          <SheetButtons>
            <Button type="submit" size="lg" aria-disabled={pending} onClick={(e) => pending && e.preventDefault()}>{pending ? "Mengirim…" : "Kirim Permintaan"}</Button>
          </SheetButtons>
        </form>
      </DrawerContent>
    </Drawer>
  );
}
