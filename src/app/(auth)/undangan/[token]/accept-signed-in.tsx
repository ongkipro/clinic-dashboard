"use client";
// G-30: accept with the account that is already signed in (one account, several clinics: IAM-3, TEN-11).
import { useActionState } from "react";
import { type AcceptState, acceptSignedInAction } from "./actions";
import s from "../../auth.module.css";

export function AcceptSignedInForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<AcceptState, FormData>(acceptSignedInAction, {});
  return (
    <form className={s.group} action={action}>
      {state.error && (
        <p className={s.error} role="alert">
          {state.error}
        </p>
      )}
      <input type="hidden" name="token" value={token} />
      <button className={s.primary} type="submit" aria-disabled={pending}>
        {pending ? "Menyimpan…" : "Terima Undangan"}
      </button>
    </form>
  );
}
