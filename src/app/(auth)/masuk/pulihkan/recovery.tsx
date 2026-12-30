"use client";
// Pulihkan Akses link page body (IAM-15; HYG-AUDIT-69): reads the token from the link's fragment (useLinkToken), asks the server for
// the person and the clinic (viewRecoveryAction) and shows the form; anything unusable shows one neutral message.
import { useEffect, useState, useTransition } from "react";
import { forgetLinkToken, useLinkToken } from "../../../../auth/link-token-client";
import { GoneNotice } from "../../gone-notice";
import { RecoverText } from "../../recover-text";
import { type RecoveryView, viewRecoveryAction } from "./actions";
import { GONE_ASK, GONE_SENT_ASK, GONE_WHAT } from "./copy";
import { RecoverForm } from "./recover-form";
import s from "../../auth.module.css";

const BASE = "/masuk/pulihkan";

export function Recovery() {
  const token = useLinkToken(BASE);
  // Keyed by the token it answers, so a second link pasted into the tab never shows the first one's answer.
  const [answer, setAnswer] = useState<{ token: string; info: RecoveryView; sent?: true }>();
  const [, startTransition] = useTransition();
  useEffect(() => {
    if (!token) return;
    let live = true; // as on the invitation: a late answer about an earlier link is dropped
    startTransition(async () => {
      const info = await viewRecoveryAction(token);
      if (!live) return;
      if (!info) forgetLinkToken(BASE);
      setAnswer({ token, info });
    });
    return () => {
      live = false;
    };
  }, [token]);

  const info = answer && answer.token === token ? answer.info : undefined;
  if (token === undefined || (token && info === undefined)) return <p className={s.lead} aria-busy="true">Memeriksa tautan…</p>;
  if (!token || !info) return <GoneNotice what={GONE_WHAT} ask={answer?.sent && answer.token === token ? GONE_SENT_ASK : GONE_ASK} />;
  return (
    <>
      <RecoverText name={info.displayName} place={info.clinic ?? "KlinikMu"} email={info.email} />
      <RecoverForm token={token} email={info.email} onGone={() => setAnswer((a) => (a?.token === token ? { token, info: null, sent: true } : a))} />
    </>
  );
}
