// Neutral 404 shared across all unknown, unpublished, suspended, revoked-counsel, and expired-branch slugs (PR-64, PR-67; Finding #8). The same
// markup as the proxy's answer to an address this host does not know, without our name: a patient looks for a clinic, not for KlinikMu.
// On the app host this file also answers a menu word that has no page of its own (/keuangan): there staff get the app's text and the way back.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { hostConfigFromEnv, hostKind } from "../../../lib/hosts";
import { NOT_FOUND_CSS, notFoundBody } from "../../../lib/not-found-page";

export const metadata: Metadata = { title: "Halaman tidak ditemukan", robots: { index: false, follow: false } };

export default async function PublicSiteNotFound() {
  const host = hostKind(hostConfigFromEnv(process.env), (await headers()).get("host")) === "app" ? "app" : "booking";
  return (
    <>
      <style>{NOT_FOUND_CSS}</style>
      <div dangerouslySetInnerHTML={{ __html: notFoundBody(host) }} />
    </>
  );
}
