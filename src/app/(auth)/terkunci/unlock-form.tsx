"use client";
import { useActionState, useSyncExternalStore } from "react";
import { lastPage } from "../../../components/shell/last-page";
import { PasswordInput } from "../password-input";
import { unlockAction, type UnlockState } from "./actions";
import s from "../auth.module.css";

const never = () => () => {};

export function UnlockForm() {
  const page = useSyncExternalStore(never, lastPage, () => ""); // where this tab was; the action checks it
  const [state, action, pending] = useActionState<UnlockState, FormData>(unlockAction, {});
  return (
    <form className={s.group} action={action} onSubmit={(e) => { if (pending) e.preventDefault(); /* a second press is a second try */ }}>
      <input type="hidden" name="halaman" value={page} />
      {state.error && (
        <p className={s.error} role="alert">
          {state.error}
        </p>
      )}
      <div className={s.field}>
        <label className={s.label} htmlFor="password">
          Kata sandi
        </label>
        <PasswordInput id="password" name="password" autoComplete="current-password" placeholder="Masukkan kata sandi" required autoFocus />
      </div>
      <button className={s.primary} type="submit" aria-disabled={pending}>
        {pending ? "Memeriksa…" : "Buka Kunci"}
      </button>
    </form>
  );
}
