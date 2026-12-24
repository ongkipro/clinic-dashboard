"use client";
// The lock over an open page (IAM-7, SET-35): the password opens the same page again, with what was typed. The page under it is hidden and
// inert (activity.tsx). Looks like /terkunci, which stays for a page that is opened while the session is locked.
import { CircleUser } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { useActionState, useEffect, useId } from "react";
import s from "../../app/(auth)/auth.module.css";
import { PasswordInput } from "../../app/(auth)/password-input";
import { SignOutLink } from "../../app/(auth)/sign-out-link";
import { type CoverState, liftCoverAction } from "../../app/(auth)/terkunci/actions";

export function LockCover({ staffId, name, clinic, minutes, ready, onOpen }: { staffId: string; name: string; clinic: string; minutes: number; /** the lock is on its way: it must not arrive after the password */ ready: (on: boolean) => Promise<unknown>; onOpen: () => void }) {
  const [state, action, pending] = useActionState<CoverState, FormData>(async (prev, form) => {
    try {
      await ready(true);
      return await liftCoverAction(prev, form);
    } catch (e) {
      unstable_rethrow(e); // the way to the sign-in screen
      return { error: "Koneksi terputus. Coba Lagi." };
    } finally {
      void ready(false);
    }
  }, {});
  const id = useId();
  useEffect(() => {
    if (state.open) onOpen();
    else if (state.other) window.location.reload();
  }, [state, onOpen]);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} className={s.screen}>
      <div className={s.panel}>
        <div className={s.brandHead}>
          <span className={s.brandMark}>{clinic}</span>
          <h1 id={`${id}-t`} className={s.title}>Layar terkunci</h1>
          <p id={`${id}-d`} className={s.lead}>{`Tidak ada aktivitas selama ${minutes} menit. Masukkan kata sandi untuk melanjutkan; isian di halaman ini masih ada.`}</p>
        </div>
        <p className={s.account}>
          <CircleUser aria-hidden="true" />
          <span>Masuk sebagai <strong>{name}</strong></span>
        </p>
        <form className={s.group} action={action} onSubmit={(e) => { if (pending) e.preventDefault(); /* a second press is a second try, and five wrong ones end the session */ }}>
          <input type="hidden" name="staf" value={staffId} />
          {state.error && <p className={s.error} role="alert">{state.error}</p>}
          <div className={s.field}>
            <label className={s.label} htmlFor={`${id}-p`}>Kata sandi</label>
            <PasswordInput id={`${id}-p`} name="password" autoComplete="current-password" placeholder="Masukkan kata sandi" required autoFocus />
          </div>
          <button className={s.primary} type="submit" aria-disabled={pending}>{pending ? "Memeriksa…" : "Buka Kunci"}</button>
        </form>
        <SignOutLink prompt="Bukan Anda?" label="Keluar dan masuk sebagai pengguna lain" />
      </div>
    </div>
  );
}
