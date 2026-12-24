// Not found on the app host (G-22 / H-16, UI-5): an unknown address of two or more words. The proxy answers a one-word unknown address and the
// addresses of another host itself, with the same markup (src/lib/not-found-page.ts), so the two cannot be told apart. No JavaScript is
// needed: the link is a plain anchor, so it also works where the prerendered copy's scripts carry no CSP nonce. "/" sends a signed-in user on
// to their role's landing page, and anyone else to /masuk. The vendor console and the public site keep their own not-found files.
import type { Metadata } from "next";
import { APP_ICONS } from "../lib/icons";
import { NOT_FOUND_CSS, notFoundBody } from "../lib/not-found-page";
import { PRODUCT } from "../lib/product";

export const metadata: Metadata = {
  title: `Halaman tidak ditemukan · ${PRODUCT}`,
  robots: { index: false, follow: false },
  ...APP_ICONS,
};

export default function NotFound() {
  return (
    <>
      <style>{NOT_FOUND_CSS}</style>
      <div dangerouslySetInnerHTML={{ __html: notFoundBody("app") }} />
    </>
  );
}
