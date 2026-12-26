// Not found on the app host (G-22 / H-16, UI-5): a page that calls notFound() and has no not-found file nearer than this one. An address no page
// answers to never comes here: the proxy answers a one-word one and [...lain]/route.ts a longer one, with the same markup (src/lib/not-found-page.ts), so
// they cannot be told apart. The link is a plain anchor: no JavaScript is needed. "/" sends a signed-in user on to their role's landing page, and anyone
// else to /masuk. The vendor console and the public site keep their own not-found files.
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
