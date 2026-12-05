// Pulihkan Akses link (IAM-15): /masuk/pulihkan#<token>, opened by the staff member the Owner issued it for, before sign-in. HYG-AUDIT-69:
// the token is in the fragment, which no server sees; the client component (recovery.tsx) reads it, clears it and posts it. Shows the
// person and the clinic for an open, unexpired link only; anything else shows one neutral message. The page sends no referrer.
import type { Metadata } from "next";
import { AuthHeader } from "../../auth-header";
import { Recovery } from "./recovery";
import s from "../../auth.module.css";

export const metadata: Metadata = { title: "Pulihkan Akses", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function PulihkanPage() {
  return (
    <main className={s.screen}>
      <div className={s.panel}>
        <AuthHeader title="Pulihkan Akses" />
        <Recovery />
      </div>
    </main>
  );
}
