// KlinikMu site root (HYG-AUDIT-93, DEC-219): served only on SITE_HOST, where src/proxy.ts rewrites each address
// of SITE_PAGES here (src/lib/hosts.ts SITE_ROUTE; every other host refuses /klinikmu). Every page renders per request,
// so the proxy's per-response CSP nonce reaches Next's scripts (DEC-208).
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { SITE_ICONS } from "../../lib/icons";
import "./site.css";

export const instant = false;
export const metadata: Metadata = { icons: SITE_ICONS };

export default async function KlinikMuSiteLayout({ children }: { children: ReactNode }) {
  await connection();
  return children;
}
