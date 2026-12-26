// Aftercare pages (PR-70) on the booking host render per request (build output ƒ, never a prerendered ◐ shell), so Next.js
// stamps the per-response CSP nonce onto every script (HYG-AUDIT-70; same rule as the public site and sign-in layouts).
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { FieldCheck } from "../../../components/ui/field-check";
import { CLINIC_ICONS } from "../../../lib/icons";

export const instant = false;
export const metadata: Metadata = { icons: CLINIC_ICONS };

export default async function AftercareLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <>
      <FieldCheck />
      {children}
    </>
  );
}
