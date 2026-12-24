// Undangan Tim KlinikMu (HYG-003, DEC-036): the one-time link, /vendor/undangan#<token> (HYG-AUDIT-69: the token is in the fragment,
// which no server sees; invitation.tsx reads it, clears it and posts it). The person sets a password here; TOTP enrolment is forced
// at the first sign-in.
import type { Metadata } from "next";
import { AuthHeader } from "../../(auth)/auth-header";
import { VENDOR_ROLE_LABEL } from "../_lib/shell";
import { VendorInvitation } from "./invitation";
import s from "../_lib/console.module.css";

export const metadata: Metadata = { title: "Undangan Tim KlinikMu", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function VendorUndanganPage() {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader surface="vendor" title="Undangan Tim KlinikMu" />
        <VendorInvitation labels={VENDOR_ROLE_LABEL} />
      </div>
    </main>
  );
}
