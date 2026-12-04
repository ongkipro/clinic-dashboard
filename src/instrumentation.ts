// Startup checks (HYG-AUDIT-53): a partial OBJECT_STORE_* configuration or an object store without KEK_FILE stops the server
// before it serves a request (never a silent fallback to the database stores).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { configuredObjects } = await import("./lib/object-store");
    configuredObjects();
  }
}
