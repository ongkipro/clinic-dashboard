// Vendor console root segment (SEC-21, UX-40–UX-49 shell). Every vendor page renders
// per request: the CSP nonce is fresh per response and Next.js stamps it on its scripts
// only during a request render, so no vendor page may have a prerendered shell (its
// inline scripts would carry no nonce and the CSP would block them).
// `await connection()` above the whole subtree makes every vendor route request-time
// (build output ƒ); `instant = false` records that this segment blocks on purpose.
// tests/platform/hosts.spec.ts fails if any vendor page serves a script without the nonce.
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { FieldCheck } from "../../components/ui/field-check";
import { CONSOLE_ICONS } from "../../lib/icons";
import { RailFrame } from "./_lib/rail";
import { RAIL_COOKIE } from "./_lib/rail-cookie";

export const instant = false;

// Each page names itself ("Klinik · Konsol KlinikMu"); a page without a title keeps "Konsol KlinikMu".
export const metadata: Metadata = {
  title: { template: "%s · Konsol KlinikMu", default: "Konsol KlinikMu" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  icons: CONSOLE_ICONS,
};
export const viewport: Viewport = { themeColor: "#F5F7FF" };

export default async function VendorRoot({ children }: { children: React.ReactNode }) {
  await connection();
  const kept = (await cookies()).get(RAIL_COOKIE)?.value;
  return <RailFrame kept={kept === "1" ? true : kept === "0" ? false : undefined}><FieldCheck />{children}</RailFrame>;
}
