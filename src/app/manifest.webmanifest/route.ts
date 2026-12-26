// "Tambahkan ke layar utama" on a tablet at the front desk. A route of its own instead of Next's manifest.ts, which would link it on every host,
// a patient's page too; only the app host serves it (src/lib/hosts.ts APP_FILES). Nothing of a clinic is in it, and there is no service worker:
// the app is never usable from a stale copy.
import { PRODUCT } from "../../lib/product";
import { MANIFEST_ICONS } from "../../lib/icons";

export function GET(): Response {
  return Response.json(
    { id: "/", name: PRODUCT, short_name: PRODUCT, lang: "id", start_url: "/", scope: "/", display: "standalone", background_color: "#F0FAFE", theme_color: "#F0FAFE", icons: MANIFEST_ICONS },
    { headers: { "content-type": "application/manifest+json" } },
  );
}
