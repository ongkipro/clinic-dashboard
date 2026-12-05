// Aftercare pages (PR-70) on the booking host render per request (build output ƒ, never a prerendered ◐ shell), so Next.js
// stamps the per-response CSP nonce onto every script (HYG-AUDIT-70; same rule as the public site and sign-in layouts).
import type { ReactNode } from "react";
import { connection } from "next/server";

export const instant = false;

export default async function AftercareLayout({ children }: { children: ReactNode }) {
  await connection();
  return children;
}
