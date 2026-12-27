// Pulihkan Akses link (IAM-15): /masuk/pulihkan#<token>, opened by the person it was issued for (by their Owner, or by KlinikMu for an only
// Owner: 0415), before sign-in. HYG-AUDIT-69: the token is in the fragment, which no server sees; the client component (recovery.tsx) reads
// it, clears it and posts it. Shows the person and the clinic for an open, unexpired link only; anything else shows one neutral message.
import type { Metadata } from "next";
import { PintuKhususScene } from "../../../../components/art/scenes";
import { ClinicFrame } from "../../clinic-frame";
import { Recovery } from "./recovery";

export const metadata: Metadata = { title: "Pulihkan Akses", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function PulihkanPage() {
  return (
    <ClinicFrame scene={<PintuKhususScene className="block h-auto w-full" />} title="Pulihkan akses">
      <Recovery />
    </ClinicFrame>
  );
}
