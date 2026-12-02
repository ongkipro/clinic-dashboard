// Undangan staf (UX-3): the invite link. Shows the clinic and the person invited; nothing
// else about the tenant. An invalid, used or expired token shows one message and the way to
// sign in. G-30 (IAM-3, TEN-11, DEC-024): a person who already has an account signs in first; the page then reads the
// session and offers "Terima Undangan" for that account (the database checks the email), or says that another account is
// signed in and offers Keluar.
import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { appPool } from "../../../../modules/org/context/store";
import { lookupInvite, lookupOwnerInvite } from "../../../../modules/org/staff/staff";
import { getAuth } from "../../../../auth/instance";
import { AuthHeader } from "../../auth-header";
import { SignOutLink } from "../../sign-out-link";
import { AcceptForm } from "./accept-form";
import { AcceptSignedInForm } from "./accept-signed-in";
import s from "../../auth.module.css";

export const metadata: Metadata = { title: "Undangan Staf", robots: { index: false, follow: false }, referrer: "no-referrer" };

async function Invitation({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const valid = /^[A-Za-z0-9_-]{20,64}$/.test(token);
  const info = valid ? await lookupInvite(await appPool(), token) : null;
  // The first Owner of a new clinic (DEC-033): issued from the vendor console.
  const owner = !info && valid ? await lookupOwnerInvite(await appPool(), token) : null;
  if (owner) {
    return (
      <>
        <p className={s.lead}>
          <strong>{owner.displayName}</strong>, Anda didaftarkan sebagai Owner {owner.clinic}.
        </p>
        <Accept token={token} email={owner.email} create="Buat kata sandi untuk akun Anda. Setelah masuk, Anda akan memasang aplikasi autentikator." />
      </>
    );
  }
  if (!info) {
    return (
      <div className={s.group} role="status">
        <p className={s.lead}>Undangan sudah tidak berlaku. Minta undangan baru ke klinik Anda.</p>
        <Link prefetch={false} className={s.secondary} href="/masuk">
          Ke halaman Masuk
        </Link>
      </div>
    );
  }
  return (
    <>
      <p className={s.lead}>
        {info.clinic} mengundang <strong>{info.displayName}</strong> sebagai {info.roles.map((r) => ROLE_LABEL[r]).join(", ")}.
      </p>
      <Accept token={token} email={info.email} create="Buat kata sandi untuk akun staf Anda." />
    </>
  );
}

// Who is signed in decides the form: nobody → a new account (or "sign in first"); the invited email → accept with that account;
// another account → say so and offer Keluar. The email is shown to the person who holds the link only.
async function Accept({ token, email, create }: { token: string; email: string; create: string }) {
  const h = await headers();
  const auth = await getAuth();
  const session = await auth.checkSession(h, { activity: false });
  if (session.gate === "anonymous") {
    return (
      <>
        <p className={s.lead}>{create}</p>
        <AcceptForm token={token} email={email} />
        <p className={s.hint}>
          Sudah punya akun dengan email ini?{" "}
          <Link prefetch={false} href={`/masuk?undangan=${token}`}>
            Masuk
          </Link>
          ; setelah itu Anda kembali ke undangan ini.
        </p>
      </>
    );
  }
  const signedIn = (await auth.ownSecurity(h))?.email ?? "";
  if (signedIn.toLowerCase() !== email.toLowerCase()) {
    return (
      <div className={s.group} role="status">
        <p className={s.lead}>
          Anda sedang masuk sebagai {signedIn || "akun lain"}. Undangan ini untuk {email}. Keluar, lalu masuk dengan email undangan.
        </p>
        <SignOutLink to={`/undangan/${token}`} />
      </div>
    );
  }
  if (session.gate !== "ok") {
    return (
      <div className={s.group} role="status">
        <p className={s.lead}>Selesaikan masuk ke akun Anda dulu; setelah itu Anda kembali ke undangan ini.</p>
        <Link prefetch={false} className={s.secondary} href={`/masuk?undangan=${token}`}>
          Ke halaman Masuk
        </Link>
      </div>
    );
  }
  return (
    <>
      <p className={s.lead}>Anda masuk sebagai {email}. Terima undangan untuk menambahkan klinik ini ke akun Anda.</p>
      <AcceptSignedInForm token={token} />
    </>
  );
}

export default function UndanganPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader title="Undangan Staf" />
        <Suspense fallback={<p className={s.lead} aria-busy="true" />}>
          <Invitation params={params} />
        </Suspense>
      </div>
    </main>
  );
}
