// Layout for the staff sign-in screens. Language and colour scheme come from the root
// layout; this adds the title template (each screen names itself), keeps the pages out of
// search engines, and renders per request so Next.js stamps the per-response APP_HOST CSP
// nonce onto every script.
import type { Metadata, Viewport } from "next";
import { FieldCheck } from "../../components/ui/field-check";
import { APP_ICONS } from "../../lib/icons";
import { PRODUCT } from "../../lib/product";
import { connection } from "next/server";

export const instant = false;

export const metadata: Metadata = {
  title: { template: `%s · ${PRODUCT}`, default: `Masuk · ${PRODUCT}` },
  robots: { index: false, follow: false },
  ...APP_ICONS,
};

// The entry pages stand on the tinted frame; the browser bar continues it.
export const viewport: Viewport = { themeColor: "#F0FAFE" };

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return <><FieldCheck />{children}</>;
}
