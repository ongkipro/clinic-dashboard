"use client";
// G-30: accept with the account that is already signed in (one account, several clinics: IAM-3, TEN-11).
import { useActionState } from "react";
import { sendLink } from "../../../auth/link-token-client";
import { type AcceptState, acceptSignedInAction } from "./actions";
import { GONE, LOST } from "./copy";
import s from "../auth.module.css";

export function AcceptSignedInForm({ token, onGone }: { token: string; onGone: () => void }) {
  const [state, action, pending] = useActionState<AcceptState, FormData>(async (prev, form) => {
    // HYG-AUDIT-69: the token from the link's fragment joins the posted form here; it is never rendered into the page.
    form.set("token", token);
    const answer = await sendLink("/undangan", token, () => acceptSignedInAction(prev, form), (a) => Boolean(a?.error) && a.error !== GONE, { error: LOST });
    if (answer?.error === GONE) onGone();
    return answer;
  }, {});
  return (
    <form className={s.group} action={action} onSubmit={(e) => pending && e.preventDefault()}>
      {state?.error && (
        <p className={s.error} role="alert">
          {state.error}
        </p>
      )}
      <button className={s.primary} type="submit" aria-disabled={pending}>
        {pending ? "Menyimpan…" : "Terima Undangan"}
      </button>
    </form>
  );
}
