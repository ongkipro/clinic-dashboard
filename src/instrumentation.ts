// Startup checks (HYG-AUDIT-53): a partial OBJECT_STORE_* configuration or an object store without KEK_FILE fails the
// server's startup (never a silent fallback to the database stores). HYG-AUDIT-93: so does SITE_HOST with a loopback-IP
// HOSTNAME, which would refuse every site page (src/lib/hosts.ts siteHostnameError). A throw here does not end the process
// (Next 16.4 logs it and keeps its prepare promise rejected), so every request answers 500, the health check included
// (tests/platform/hosts.spec.ts).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { configuredObjects } = await import("./lib/object-store");
    configuredObjects();
    const { siteHostnameError } = await import("./lib/hosts");
    const bad = siteHostnameError(process.env);
    if (bad) throw new Error(bad);
  }
}
