// Undangan Tim KlinikMu (HYG-003, DEC-036): the one-time link, /vendor/undangan#<token> (HYG-AUDIT-69: the token is in the fragment,
// which no server sees; invitation.tsx reads it, clears it and posts it). The person sets a password here; TOTP enrolment is forced
// at the first sign-in.
import type { Metadata } from "next";
import { EntryFrame } from "../../(auth)/entry-frame";
import { DeretKlinikScene } from "../_lib/scene";
import { VENDOR_ROLE_LABEL } from "../_lib/shell";
import { VendorInvitation } from "./invitation";

export const metadata: Metadata = { title: "Undangan Tim KlinikMu", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function VendorUndanganPage() {
  return (
    <EntryFrame surface="vendor" scene={<DeretKlinikScene className="block h-auto w-full" />}>
      <VendorInvitation labels={VENDOR_ROLE_LABEL} />
    </EntryFrame>
  );
}
