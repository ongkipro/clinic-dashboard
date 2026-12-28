"use client";
import { startTransition, useActionState, useState } from "react";
import { sendLink, useStillHere } from "../../../auth/link-token-client";
import { firstMinute } from "../../../lib/first-minute";
import { callAuth } from "../client";
import { afterSignIn } from "../masuk/after";
import { goOn } from "../masuk/way";
import { NewPassword, newPasswordError } from "../new-password";
import { type AcceptState, acceptAction } from "./actions";
import { GONE, LOST } from "./copy";
import s from "../auth.module.css";

export function AcceptForm({ token, email, onGone }: { token: string; email: string; onGone: () => void }) {
  const here = useStillHere();
  const [typed, setTyped] = useState<string>(); // refused before anything was sent
  const [state, action, pending] = useActionState<AcceptState, FormData>(async (prev, form) => {
    // HYG-AUDIT-69: the token from the link's fragment joins the posted form here; it is never rendered into the page.
    form.set("token", token);
    const answer = await sendLink("/undangan", token, () => acceptAction(prev, form), (a) => Boolean(a?.error) && a.error !== GONE, { error: LOST });
    // The link was open when this form was drawn. Gone now may mean that this very sending got through and only its answer was lost (Next sends an
    // action again when the connection is back): the ordinary sign-in below tells, and counts as one try like any other.
    const gone = answer?.error === GONE;
    if ((!answer?.done && !gone) || !here.current) return answer;
    // The ordinary sign-in with what was just typed (its limits and checks included); without it, the sign-in page says the invitation is accepted.
    const signedIn = await callAuth("/sign-in/email", { email, password: String(form.get("password") ?? "") });
    if (!here.current) return answer;
    if (gone && (!signedIn.ok || signedIn.data.twoFactorRedirect)) {
      onGone();
      return answer;
    }
    firstMinute(true);
    if (signedIn.ok && !signedIn.data.twoFactorRedirect) await goOn(afterSignIn, "/");
    else window.location.replace("/masuk?undangan=diterima");
    return { done: true };
  }, {});
  const busy = pending || Boolean(state.done);
  const error = typed ?? state.error;
  return (
    <form
      method="post"
      className={s.group}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        const form = new FormData(event.currentTarget);
        const wrong = newPasswordError(form, email);
        setTyped(wrong);
        if (!wrong) startTransition(() => action(form));
      }}
    >
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <NewPassword email={email} error={error} />
      <button className={s.primary} type="submit" aria-disabled={busy}>
        {state.done ? "Membuka…" : pending ? "Menyimpan…" : "Terima Undangan"}
      </button>
    </form>
  );
}
