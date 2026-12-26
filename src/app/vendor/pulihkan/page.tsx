// Pulihkan Akses of the console (0415): /vendor/pulihkan#<token>, for a person of the team whose request two Pemilik Platform have
// checked. The token is in the fragment, which no server sees (recovery.tsx). Every other link gets one neutral answer.
import type { Metadata } from "next";
import { EntryFrame } from "../../(auth)/entry-frame";
import { PintuKhususScene } from "../_lib/scene";
import { VendorRecovery } from "./recovery";

export const metadata: Metadata = { title: "Pulihkan Akses", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function VendorPulihkanPage() {
  return (
    <EntryFrame surface="vendor" scene={<PintuKhususScene className="block h-auto w-full" />} title="Pulihkan akses">
      <VendorRecovery />
    </EntryFrame>
  );
}
