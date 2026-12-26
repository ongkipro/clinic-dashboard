"use client";
// Undangan staf (UX-3; HYG-AUDIT-69): reads the token from the link's fragment (useLinkToken), asks the server what the invitation
// is (viewInvitationAction) and renders the form for that session. Before HYG-AUDIT-69 this was the [token] page's server render.
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { INVITE_RETURN_COOKIE, LINK_KEEP_SECONDS } from "../../../auth/link-token";
import { forgetLinkToken, useLinkToken } from "../../../auth/link-token-client";
import { EntryHead, EntrySteps } from "../entry-frame";
import { GoneNotice } from "../gone-notice";
import { LinkFacts } from "../link-facts";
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

const STEPS = ["Kata sandi", "Autentikator", "Kode cadangan"] as const;

export function Invitation() {
  const token = useLinkToken(BASE);
  // Keyed by the token it answers, so a second link pasted into the tab never shows the first one's answer.
  const [answer, setAnswer] = useState<{ token: string; view: InvitationView }>();
  const [, startTransition] = useTransition();
  useEffect(() => {
    if (token === undefined) return;
    returnHere(false);
    if (token === null) return;
    let live = true; // a second link pasted meanwhile: the late answer of the first says nothing about it
    startTransition(async () => {
      const view = await viewInvitationAction(token);
      if (!live) return;
      if (view.kind === "gone") forgetLinkToken(BASE);
      setAnswer({ token, view });
    });
    return () => {
      live = false;
    };
  }, [token]);

  if (token === null) return <Gone />;
  const view = answer && answer.token === token ? answer.view : undefined;
  if (!token || !view) {
    return (
      <div aria-busy="true">
        <EntryHead title="Undangan" lead="Memeriksa undangan…" />
      </div>
    );
  }
  if (view.kind === "gone") return <Gone />;
  return (
    <>
      <EntryHead
        title={`Undangan dari ${view.clinic}`}
        lead={
          <>
            <strong>{view.displayName}</strong>, {view.owner ? "Anda didaftarkan sebagai Owner klinik ini." : view.back ? "selamat datang kembali di klinik ini." : "Anda diundang bekerja di klinik ini."}
          </>
        }
      />
      {view.session === "anonymous" && view.totp && !view.back && <EntrySteps steps={STEPS} at={0} />}
      <LinkFacts
        label="Isi undangan"
        facts={[
          ["Peran", view.owner ? "Owner" : view.roles.join(", ")],
          ["Cabang", view.branches.join(", ")],
          ...(view.back ? [["Hari kerja pertama", view.back.day] as [string, string]] : []),
          ["Diundang oleh", view.invitedBy],
          ["Berlaku sampai", view.until],
        ]}
      />
      <Accept token={token} view={view} onGone={() => setAnswer((a) => (a?.token === token ? { token, view: { kind: "gone" } } : a))} />
    </>
  );
}

const Gone = () => (
  <>
    <EntryHead title="Undangan" />
    <GoneNotice what={GONE_WHAT} ask={GONE_ASK} />
  </>
);

function Accept({ token, view, onGone }: { token: string; view: Extract<InvitationView, { kind: "open" }>; onGone: () => void }) {
  if (view.back && !view.back.started) {
    return <p className={s.lead} role="status">Undangan ini bisa diterima mulai {view.back.day}. Simpan tautannya dan buka lagi hari itu.</p>;
  }
  if (view.back && view.session === "anonymous") {
    return (
      <div className={s.group}>
        <p className={s.lead}>Masuk dengan akun Anda yang lama, {view.email}. Setelah itu Anda kembali ke undangan ini untuk menerimanya.</p>
        <Link prefetch={false} className={`${s.secondaryButton} ${s.cardAction}`} href="/masuk" onClick={toSignIn}>
          Masuk
        </Link>
        <p className={s.hint}>Lupa kata sandi? Minta Owner klinik memulihkan akses Anda. Jangan membuat akun baru.</p>
      </div>
    );
  }
  if (view.back?.again && view.session !== "other") {
    return (
      <div className={s.group} role="status">
        <p className={s.lead}>Anda masuk sejak sebelum berhenti bekerja di klinik ini. Keluar, lalu masuk sekali lagi untuk menerima undangan ini.</p>
        <SignOutLink to={BASE} />
      </div>
    );
  }
  if (view.session === "anonymous") {
    return (
      <>
        <p className={s.lead}>
          {view.totp
            ? "Buat kata sandi dulu. Setelah itu Anda memasang aplikasi autentikator, jadi siapkan ponsel Anda."
            : "Buat kata sandi untuk akun Anda. Setelah itu aplikasi langsung terbuka."}
        </p>
        <AcceptForm token={token} email={view.email} onGone={onGone} />
        <p className={s.hint}>
          Sudah punya akun dengan email ini?{" "}
          <Link prefetch={false} href="/masuk" onClick={toSignIn}>
            Masuk
          </Link>
          , lalu Anda kembali ke undangan ini.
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
        <p className={s.lead}>Selesaikan masuk ke akun Anda dulu, lalu Anda kembali ke undangan ini.</p>
        <Link prefetch={false} className={`${s.secondaryButton} ${s.cardAction}`} href="/masuk" onClick={toSignIn}>
          Ke halaman Masuk
        </Link>
      </div>
    );
  }
  return (
    <>
      <p className={s.lead}>Anda masuk sebagai {view.email}. {view.back ? "Terima undangan untuk bekerja lagi di klinik ini." : "Terima undangan untuk menambahkan klinik ini ke akun Anda."}</p>
      <AcceptSignedInForm token={token} onGone={onGone} />
    </>
  );
}
