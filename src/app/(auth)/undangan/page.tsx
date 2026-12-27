// Undangan staf (UX-3): the invite link, /undangan#<token> (HYG-AUDIT-69: the token is in the fragment, which no server sees). The
// page itself is the same for everyone; the client component reads the fragment, clears it and posts the token (invitation.tsx).
// An invalid, used or expired token shows one message and the way to sign in. G-30 (IAM-3, TEN-11, DEC-024): a person who already
// has an account signs in first and returns here; the page then offers "Terima Undangan" for that account (the database checks the
// email), or says that another account is signed in and offers Keluar.
import type { Metadata } from "next";
import { DeretKlinikScene } from "../../../components/art/scenes";
import { ClinicFrame } from "../clinic-frame";
import { Invitation } from "./invitation";

export const metadata: Metadata = { title: "Undangan", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function UndanganPage() {
  return (
    <ClinicFrame scene={<DeretKlinikScene className="block h-auto w-full" />}>
      <Invitation />
    </ClinicFrame>
  );
}
