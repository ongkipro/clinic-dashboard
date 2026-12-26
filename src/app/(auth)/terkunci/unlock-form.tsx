"use client";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useSyncExternalStore } from "react";
import { lastPage, lastStaff } from "../../../components/shell/last-page";
import { OFFLINE, online } from "../../../lib/online";
import { PasswordInput } from "../password-input";
import { unlockAction, type UnlockState } from "./actions";
import s from "../auth.module.css";

const never = () => () => {};

export function UnlockForm({ children }: { children?: React.ReactNode }) {
  const page = useSyncExternalStore(never, lastPage, () => ""); // where this tab was; the action checks it
  const staff = useSyncExternalStore(never, lastStaff, () => ""); // and whose page it was
  const [state, action, pending] = useActionState<UnlockState, FormData>(async (prev, form) => ((await online()) ? unlockAction(prev, form) : { error: OFFLINE }), {});
  // Another tab may have lifted the lock meanwhile: back in this one, the page asks again and goes on by itself. What was typed stays when it does not.
  const router = useRouter();
  useEffect(() => {
    const again = () => document.visibilityState === "visible" && router.refresh();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [router]);
  return (
    <form className={s.group} action={action} onSubmit={(e) => { if (pending) e.preventDefault(); /* a second press is a second try */ }}>
      <input type="hidden" name="halaman" value={page} />
      <input type="hidden" name="staf" value={staff} />
      {children}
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
