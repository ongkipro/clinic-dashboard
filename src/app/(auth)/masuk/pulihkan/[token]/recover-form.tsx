"use client";
import { useActionState } from "react";
import { PasswordInput } from "../../../password-input";
import { type RecoverState, recoverAction } from "./actions";
import s from "../../../auth.module.css";

export function RecoverForm({ token, email }: { token: string; email: string }) {
  const [state, action, pending] = useActionState<RecoverState, FormData>(recoverAction, {});
  return (
    <form className={s.group} action={action}>
      {state.error && (
        <p className={s.error} role="alert">
          {state.error}
        </p>
      )}
      <input type="hidden" name="token" value={token} />
      <div className={s.field}>
        <label className={s.label} htmlFor="email">
          Email
        </label>
        <input className={s.input} id="email" type="email" value={email} readOnly autoComplete="username" />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="password">
          Kata sandi baru
        </label>
        <PasswordInput id="password" name="password" autoComplete="new-password" placeholder="Masukkan kata sandi baru" minLength={15} maxLength={128} required />
        <p className={s.help}>Minimal 15 karakter. Boleh berupa beberapa kata.</p>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="confirm">
          Ulangi kata sandi
        </label>
        <PasswordInput id="confirm" name="confirm" autoComplete="new-password" placeholder="Ulangi kata sandi baru" minLength={15} maxLength={128} required />
      </div>
      <button className={s.primary} type="submit" aria-disabled={pending}>
        {pending ? "Menyimpan…" : "Pulihkan Akses"}
      </button>
    </form>
  );
}
