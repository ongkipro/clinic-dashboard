// Neutral 404 shared across all unknown, unpublished, suspended, revoked-counsel, and expired-branch slugs (PR-64, PR-67; Finding #8). The same
// markup as the proxy's answer to an address this host does not know, without our name: a patient looks for a clinic, not for KlinikMu.
import type { Metadata } from "next";
import { NOT_FOUND_CSS, notFoundBody } from "../../../lib/not-found-page";

export const metadata: Metadata = { title: "Halaman tidak ditemukan", robots: { index: false, follow: false } };

export default function PublicSiteNotFound() {
  return (
    <>
      <style>{NOT_FOUND_CSS}</style>
      <div dangerouslySetInnerHTML={{ __html: notFoundBody("booking") }} />
    </>
  );
}
