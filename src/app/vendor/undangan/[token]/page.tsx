// Undangan Tim Vendor (HYG-003, DEC-036): the one-time link. Shows the invited name and
// roles; an invalid, used or expired token shows one message and the way to sign in. The
// person sets a password here; TOTP enrolment is forced at the first sign-in.
import type { Metadata } from "next";
import Link from "next/link";
import { AuthHeader } from "../../../(auth)/auth-header";
import { lookupMemberInvite } from "../../../../modules/vendor/team/team";
import { vendorPool } from "../../_lib/server";
import { VENDOR_ROLE_LABEL } from "../../_lib/shell";
import { MemberAcceptForm } from "./accept-form";
import s from "../../_lib/console.module.css";

export const metadata: Metadata = { title: "Undangan Tim Vendor", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function VendorUndanganPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = /^[A-Za-z0-9_-]{20,64}$/.test(token) ? await lookupMemberInvite(await vendorPool(), token) : null;
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader surface="vendor" title="Undangan Tim Vendor" />
        {info ? (
          <>
            <p className={s.lead}>
              <strong>{info.name}</strong>, Anda diundang sebagai {info.roles.map((r) => VENDOR_ROLE_LABEL[r]).join(", ")}. Buat kata sandi untuk akun Anda. Setelah masuk, Anda akan memasang aplikasi autentikator.
            </p>
            <MemberAcceptForm token={token} email={info.email} />
          </>
        ) : (
          <div className={s.box} role="status">
            <p className={s.boxText}>Undangan sudah tidak berlaku. Minta undangan baru ke Pemilik Platform.</p>
            <Link prefetch={false} className={s.plain} href="/vendor/masuk">
              Ke halaman Masuk
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
