// HYG-AUDIT-31 preparation (wave 18, round 3): the Meta webhook GET handshake through the real route. With WHATSAPP_* set it answers
// only the configured verify token; without it the mock rule (KEK-derived token, 404 without a ring or in production) is unchanged.
// Never cached; app host only. No network, no database.
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../../src/app/api/v1/webhooks/meta/route";
import type { KekRing } from "../../src/lib/keys/envelope";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { parseWhatsappConfig, setWhatsappConfigForTests } from "../../src/modules/messaging/cloud/config";
import { mockMetaAppSecret } from "../../src/modules/messaging/inbox/mock";

const TOKEN = "verify-token-sintetis-01";
const cfg = parseWhatsappConfig({
  WHATSAPP_GRAPH_VERSION: "v21.0", WHATSAPP_APP_SECRET: "0123456789abcdef0123456789abcdef", WHATSAPP_VERIFY_TOKEN: TOKEN,
  WHATSAPP_OTP_PHONE_NUMBER_ID: "100000000000001", WHATSAPP_OTP_ACCESS_TOKEN: "EAAG-sintetis-bukan-token-asli-000000",
})!;
const RING: KekRing = { current: 1, keys: new Map([[1, Buffer.alloc(32, 9)]]) };
const get = (token: string, mode = "subscribe", challenge = "1158201444") =>
  GET(new Request(`http://app.test/api/v1/webhooks/meta?hub.mode=${mode}&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=${challenge}`));
const noStore = (r: Response) => expect(r.headers.get("cache-control")).toBe("no-store");

afterEach(() => {
  setWhatsappConfigForTests(undefined);
  setKekRingForTests(undefined);
  vi.unstubAllEnvs();
});

describe("Meta webhook GET with WHATSAPP_* configured", () => {
  it("the configured token returns the challenge as text/plain; never cached", async () => {
    setWhatsappConfigForTests(cfg);
    const r = await get(TOKEN);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("1158201444");
    expect(r.headers.get("content-type")).toBe("text/plain");
    noStore(r);
  });
  it("a wrong, longer, shorter or empty token, the mock token, a wrong mode or a bad challenge is 403", async () => {
    setKekRingForTests(RING);
    vi.stubEnv("DEPLOY_ENV", "local");
    const mock = createHmac("sha256", mockMetaAppSecret()!).update("verify-token").digest("hex");
    setWhatsappConfigForTests(cfg);
    for (const t of ["verify-token-sintetis-02", `${TOKEN}x`, TOKEN.slice(0, -1), "", mock]) {
      const r = await get(t);
      expect(r.status, t).toBe(403);
      expect(await r.text()).toBe("");
      noStore(r);
    }
    expect((await get(TOKEN, "unsubscribe")).status).toBe(403);
    expect((await get(TOKEN, "subscribe", "<script>")).status).toBe(403);
  });
});

describe("Meta webhook GET without WHATSAPP_* (unchanged mock rule)", () => {
  it("the KEK-derived mock token returns the challenge, any other is 403", async () => {
    setWhatsappConfigForTests(null);
    setKekRingForTests(RING);
    vi.stubEnv("DEPLOY_ENV", "local");
    const mock = createHmac("sha256", mockMetaAppSecret()!).update("verify-token").digest("hex");
    const ok = await get(mock);
    expect([ok.status, await ok.text()]).toEqual([200, "1158201444"]);
    noStore(ok);
    const bad = await get(TOKEN);
    expect(bad.status).toBe(403);
    noStore(bad);
  });
  it("no key ring, or production: 404", async () => {
    setWhatsappConfigForTests(null);
    vi.stubEnv("DEPLOY_ENV", "local");
    expect((await get("x")).status).toBe(404);
    setKekRingForTests(RING);
    vi.stubEnv("DEPLOY_ENV", "production");
    const r = await get(createHmac("sha256", Buffer.alloc(32)).update("verify-token").digest("hex"));
    expect(r.status).toBe(404);
    noStore(r);
  });
});

describe("Meta webhook on the hosts", () => {
  it("app host: allowed and the proxy marks it private, no-store; booking and vendor hosts: refused", async () => {
    vi.stubEnv("APP_HOST", "app.test");
    vi.stubEnv("BOOKING_HOST", "booking.test");
    vi.stubEnv("VENDOR_HOST", "vendor.test");
    const { proxy } = await import("../../src/proxy");
    const req = (host: string) => new NextRequest(new URL(`http://${host}/api/v1/webhooks/meta?hub.mode=subscribe`), { headers: { host } });
    const app = await proxy(req("app.test"));
    expect(app.headers.get("x-middleware-next")).toBe("1");
    expect(app.headers.get("cache-control")).toBe("private, no-store");
    for (const h of ["booking.test", "vendor.test"]) expect((await proxy(req(h))).status, h).toBe(404);
  });
});
