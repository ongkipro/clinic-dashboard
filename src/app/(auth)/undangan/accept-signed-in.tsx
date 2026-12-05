"use client";
// G-30: accept with the account that is already signed in (one account, several clinics: IAM-3, TEN-11).
import { useActionState } from "react";
import { forgetLinkToken, keepLinkToken } from "../../../auth/link-token-client";
import { type AcceptState, acceptSignedInAction } from "./actions";
import { GONE } from "./copy";
import s from "../auth.module.css";

export function AcceptSignedInForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<AcceptState, FormData>(async (prev, form) => {
    // HYG-AUDIT-69: the token from the link's fragment joins the posted form here; it is never rendered into the page.
    form.set("token", token);
    // Dropped from the tab while the answer is pending; kept again only when the link is still usable (not on success or "gone").
    forgetLinkToken("/undangan");
    const answer = await acceptSignedInAction(prev, form);
    if (answer?.error && answer.error !== GONE) keepLinkToken("/undangan", token);
    return answer;
  }, {});
  return (
    <form className={s.group} action={action}>
      {state.error && (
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
