"use client";
// Undangan staf (UX-3; HYG-AUDIT-69): reads the token from the link's fragment (useLinkToken), asks the server what the invitation
// is (viewInvitationAction) and renders the form for that session. Before HYG-AUDIT-69 this was the [token] page's server render.
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { INVITE_RETURN_COOKIE, LINK_KEEP_SECONDS } from "../../../auth/link-token";
import { forgetLinkToken, useLinkToken } from "../../../auth/link-token-client";
import { GoneNotice } from "../gone-notice";
import { SignOutLink } from "../sign-out-link";
import { AcceptForm } from "./accept-form";
import { AcceptSignedInForm } from "./accept-signed-in";
import { type InvitationView, viewInvitationAction } from "./actions";
import { GONE_ASK, GONE_WHAT } from "./copy";
import s from "../auth.module.css";

const BASE = "/undangan";

// G-30: sign in first, then come back here (/masuk/dipulihkan reads the flag; the token stays in this tab's sessionStorage).
const returnHere = (on: boolean) => {
  const secure = location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${INVITE_RETURN_COOKIE}=${on ? `1; max-age=${LINK_KEEP_SECONDS}` : "; max-age=0"}; path=/; samesite=strict${secure}`;
};
// The way to /masuk is a full page load, so this page and the token it holds are gone, not kept alive as a hidden route.
const toSignIn = (e: React.MouseEvent<HTMLAnchorElement>) => {
  e.preventDefault();
  returnHere(true);
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load on purpose (above)
  location.assign("/masuk");
};

// `scene`: the drawing above an open invitation, made on the server (undangan/page.tsx).
export function Invitation({ scene }: { scene?: React.ReactNode }) {
  const token = useLinkToken(BASE);
  // Keyed by the token it answers, so a second link pasted into the tab never shows the first one's answer.
  const [answer, setAnswer] = useState<{ token: string; view: InvitationView }>();
  const [, startTransition] = useTransition();
  useEffect(() => {
    if (token === undefined) return;
    returnHere(false);
    if (token === null) return;
    startTransition(async () => {
      const view = await viewInvitationAction(token);
      if (view.kind === "gone") forgetLinkToken(BASE);
      setAnswer({ token, view });
    });
  }, [token]);

  if (token === null) return <Gone />;
  const view = answer && answer.token === token ? answer.view : undefined;
  if (!token || !view) return <p className={s.lead} aria-busy="true" />;
  if (view.kind === "gone") return <Gone />;
  return (
    <>
      {scene}
      {view.owner ? (
        <p className={s.lead}>
          <strong>{view.displayName}</strong>, Anda didaftarkan sebagai Owner {view.clinic}.
        </p>
      ) : (
        <p className={s.lead}>
          {view.clinic} mengundang <strong>{view.displayName}</strong> sebagai {view.roles.join(", ")}.
        </p>
      )}
      <Accept token={token} view={view} />
    </>
  );
}

const Gone = () => <GoneNotice what={GONE_WHAT} ask={GONE_ASK} />;

function Accept({ token, view }: { token: string; view: Extract<InvitationView, { kind: "open" }> }) {
  if (view.session === "anonymous") {
    return (
      <>
        <p className={s.lead}>
          {view.owner
            ? "Buat kata sandi untuk akun Anda. Setelah masuk, Anda akan memasang aplikasi autentikator."
            : "Buat kata sandi untuk akun staf Anda."}
        </p>
        <AcceptForm token={token} email={view.email} />
        <p className={s.hint}>
          Sudah punya akun dengan email ini?{" "}
          <Link prefetch={false} href="/masuk" onClick={toSignIn}>
            Masuk
          </Link>
          ; setelah itu Anda kembali ke undangan ini.
        </p>
      </>
    );
  }
  if (view.session === "other") {
    return (
      <div className={s.group} role="status">
        <p className={s.lead}>
          Anda sedang masuk sebagai {view.signedIn || "akun lain"}. Undangan ini untuk {view.email}. Keluar, lalu masuk dengan email undangan.
        </p>
        <SignOutLink to={BASE} />
      </div>
    );
  }
  if (view.session === "unfinished") {
    return (
      <div className={s.group} role="status">
        <p className={s.lead}>Selesaikan masuk ke akun Anda dulu; setelah itu Anda kembali ke undangan ini.</p>
        <Link prefetch={false} className={`${s.secondaryButton} ${s.cardAction}`} href="/masuk" onClick={toSignIn}>
          Ke halaman Masuk
        </Link>
      </div>
    );
  }
  return (
    <>
      <p className={s.lead}>Anda masuk sebagai {view.email}. Terima undangan untuk menambahkan klinik ini ke akun Anda.</p>
      <AcceptSignedInForm token={token} />
    </>
  );
}
