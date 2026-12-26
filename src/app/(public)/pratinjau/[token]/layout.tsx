// Previews of custom designs on the booking host render per request, as every public page (src/app/(public)/[slug]/layout.tsx).
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { CLINIC_ICONS } from "../../../../lib/icons";

export const instant = false;
export const metadata: Metadata = { title: "Pratinjau desain situs", icons: CLINIC_ICONS, robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function PreviewLayout({ children }: { children: ReactNode }) {
  await connection();
  return children;
}
