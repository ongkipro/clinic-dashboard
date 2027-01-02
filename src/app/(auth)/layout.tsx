// Layout for the staff sign-in screens. Language and colour scheme come from the root
// layout; this adds the title template (each screen names itself), keeps the pages out of
// search engines, and renders per request so Next.js stamps the per-response APP_HOST CSP
// nonce onto every script.
import type { Metadata, Viewport } from "next";
import { FieldCheck } from "../../components/ui/field-check";
import { PRODUCT } from "../../lib/product";
import { connection } from "next/server";
import { deviceLook, lookIcons } from "../../modules/org/sign-in-look/device";

export const instant = false;

// The clinic this browser belongs to names the tab and gives its icon (DEC-368).
export async function generateMetadata(): Promise<Metadata> {
  const name = (await deviceLook())?.name ?? PRODUCT;
  return { title: { template: `%s · ${name}`, default: `Masuk · ${name}` }, robots: { index: false, follow: false }, ...(await lookIcons()) };
}

// The entry pages stand on the tinted frame; the browser bar continues it, and stays white beside the colour of a clinic.
export async function generateViewport(): Promise<Viewport> {
  return { themeColor: (await deviceLook()) ? "#FFFFFF" : "#F0FAFE", interactiveWidget: "resizes-content" };
}

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return <><FieldCheck />{children}</>;
}
