// The app server of a browser run with WhatsApp sending switched on and Meta played by this file (a spec's `// Server:` header, scripts/ui-run.sh).
// It is loaded before the server: synthetic WHATSAPP_* made for this run (deploy/whatsapp.md), and a fetch that answers for graph.facebook.com
// and refuses every other host outside this machine, so nothing reaches Meta (AGENTS.md: no live call from tests).
import { randomBytes } from "node:crypto";

const hex = (n) => randomBytes(n).toString("hex");
Object.assign(process.env, {
  WHATSAPP_GRAPH_VERSION: "v21.0", WHATSAPP_APP_SECRET: hex(16), WHATSAPP_VERIFY_TOKEN: hex(16), WHATSAPP_OTP_PHONE_NUMBER_ID: "6100000099", WHATSAPP_OTP_ACCESS_TOKEN: hex(16),
});

const real = globalThis.fetch;
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9.-]+\.localhost)$/;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (LOOPBACK.test(url.hostname)) return real(input, init);
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (url.hostname === "graph.facebook.com" && method === "POST" && url.pathname.endsWith("/messages")) return Response.json({ messages: [{ id: `wamid.STUB${hex(8)}` }] });
  if (url.hostname === "graph.facebook.com" && method === "GET" && url.pathname.endsWith("/message_templates")) return Response.json({ data: [] });
  throw new TypeError(`refused in a browser run: ${method} ${url.hostname}`);
};
