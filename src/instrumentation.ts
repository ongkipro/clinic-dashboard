// Startup checks (HYG-AUDIT-53): a partial OBJECT_STORE_* configuration or an object store without KEK_FILE fails the
// server's startup (never a silent fallback to the database stores). HYG-AUDIT-93: so does a loopback-IP HOSTNAME, which
// would refuse every site and clinic page (src/lib/hosts.ts siteHostnameError), and a missing or wrong address configuration
// of the clinics (DOM-1, clinicSiteConfig). A throw here does not end the process
// (Next 16.4 logs it and keeps its prepare promise rejected), so every request answers 500, the health check included
// (tests/platform/hosts.spec.ts).
import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // go-live: a missing, short, demo or local value of a production server (it would otherwise be found by the first person who needs it)
    (await import("./lib/production-config")).checkProductionConfig();
    // a broken key file would otherwise be found by the first patient whose identity number is saved
    (await import("./lib/keys/runtime")).kekRing();
    const { configuredObjects } = await import("./lib/object-store");
    configuredObjects();
    const { siteHostnameError } = await import("./lib/hosts");
    const bad = siteHostnameError(process.env);
    if (bad) throw new Error(bad);
    const { checkClinicSiteConfig } = await import("./modules/public-site/hosts");
    checkClinicSiteConfig();
    // a partial WHATSAPP_* set (deploy/whatsapp.md) would fail the pages that say whether messages go out
    (await import("./modules/messaging/cloud/config")).whatsappConfig();
  }
}

// A page, route or action that failed: one line with the code its error page shows ("Kode", components/ui/failure-code.tsx) and the clinic, so that
// what staff read out on the phone is found. The route's pattern, never the address: a search word stands in it.
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  (await import("./lib/log")).logFailure("request failed", error, { route: context.routePath, type: context.routeType, method: request.method });
};
