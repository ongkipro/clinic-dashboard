// src/lib/turnstile.ts (G-07, DEC-138 (5); shared by the booking OTP route and the site's Ajukan Demo endpoint, HYG-AUDIT-94), and
// ipQuotaKey, the part of the client address the site's per-address quota counts (an IPv6 address by its /64; HYG-AUDIT-94 review).
// No network: `fetch` is stubbed in every case and the stub records each call, so a branch that must not call Cloudflare is proven
// not to. The secret below is a dummy passed as the `env` argument only (process.env is never given one).
import { afterEach, describe, expect, it, vi } from "vitest";
import { ipQuotaKey, publicClientIp, TURNSTILE_SITEVERIFY, verifyTurnstile } from "../../src/lib/turnstile";

const SECRET = { TURNSTILE_SECRET_KEY: "dummy-secret-never-sent-anywhere" };
type Call = { url: string; init: RequestInit };

function stub(answer: () => Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return answer();
  });
  return calls;
}
const json = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("verifyTurnstile", () => {
  it("without a secret: passes outside production only, and never calls Cloudflare", async () => {
    const calls = stub(json({ success: false }));
    for (const DEPLOY_ENV of ["local", "staging", "demo"]) expect(await verifyTurnstile("", "203.0.113.5", { DEPLOY_ENV }), DEPLOY_ENV).toBe(true);
    // DEPLOY_ENV unset or unknown is production (envOf): fails closed.
    for (const DEPLOY_ENV of ["production", undefined, "prod"]) expect(await verifyTurnstile("tok", "203.0.113.5", { DEPLOY_ENV }), String(DEPLOY_ENV)).toBe(false);
    expect(calls).toEqual([]);
  });

  it("with a secret: posts the secret, the token and the client address to siteverify, and passes only on success: true", async () => {
    const calls = stub(json({ success: true }));
    expect(await verifyTurnstile("tok-1", "203.0.113.5", { ...SECRET, DEPLOY_ENV: "local" })).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(TURNSTILE_SITEVERIFY);
    expect(calls[0].url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(calls[0].init.method).toBe("POST");
    const body = new URLSearchParams(String(calls[0].init.body));
    expect(Object.fromEntries(body)).toEqual({ secret: SECRET.TURNSTILE_SECRET_KEY, response: "tok-1", remoteip: "203.0.113.5" });
  });

  it("with a secret it fails closed: no token, an error answer, success not exactly true, bad JSON, a network error", async () => {
    let calls = stub(json({ success: true }));
    expect(await verifyTurnstile("", "203.0.113.5", SECRET)).toBe(false);
    expect(calls).toEqual([]); // no token: no call
    for (const answer of [json({ success: true }, 500), json({ success: false }), json({ success: "true" }), json({}), async () => new Response("<html>", { status: 200 })]) {
      calls = stub(answer);
      expect(await verifyTurnstile("tok", "203.0.113.5", { ...SECRET, DEPLOY_ENV: "local" })).toBe(false);
      expect(calls).toHaveLength(1);
    }
    stub(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await verifyTurnstile("tok", "203.0.113.5", SECRET)).toBe(false);
  });
});

describe("publicClientIp", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it("production needs TRUSTED_IP_HEADER and a non-empty value of it; the first listed address is the client", () => {
    expect(publicClientIp(h({ "x-real-ip": "203.0.113.5" }), { DEPLOY_ENV: "production" })).toBeNull();
    expect(publicClientIp(h({}), { DEPLOY_ENV: "production", TRUSTED_IP_HEADER: "cf-connecting-ip" })).toBeNull();
    expect(publicClientIp(h({ "cf-connecting-ip": " " }), { DEPLOY_ENV: "production", TRUSTED_IP_HEADER: "cf-connecting-ip" })).toBeNull();
    expect(publicClientIp(h({ "cf-connecting-ip": "203.0.113.5, 10.0.0.1" }), { DEPLOY_ENV: "production", TRUSTED_IP_HEADER: "cf-connecting-ip" })).toBe("203.0.113.5");
  });
  it("outside production: the configured header, else x-real-ip, else loopback", () => {
    expect(publicClientIp(h({ "x-real-ip": "198.51.100.7" }), { DEPLOY_ENV: "local" })).toBe("198.51.100.7");
    expect(publicClientIp(h({ "x-client": "198.51.100.8" }), { DEPLOY_ENV: "staging", TRUSTED_IP_HEADER: "x-client" })).toBe("198.51.100.8");
    expect(publicClientIp(h({}), { DEPLOY_ENV: "local" })).toBe("127.0.0.1");
  });
});

describe("ipQuotaKey", () => {
  it("an IPv4 address counts whole", () => {
    expect(ipQuotaKey("203.0.113.5")).toBe("203.0.113.5");
    expect(ipQuotaKey(" 203.0.113.5 ")).toBe("203.0.113.5");
    expect(ipQuotaKey("203.0.113.6")).not.toBe(ipQuotaKey("203.0.113.5"));
  });
  it("an IPv6 address counts by its /64: every address and notation in one /64 gives one key, \"::\" expanded, case and zone ignored", () => {
    for (const a of ["2001:db8:0:1::1", "2001:DB8:0:1:ffff:ffff:ffff:ffff", "2001:0db8:0000:0001:0000:0000:0000:0000", "2001:db8::1:0:0:0:1",
      "2001:db8:0:1:1:2:3.4.5.6", "2001:db8:0:1::abcd%eth0", " 2001:db8:0:1::2 "]) {
      expect(ipQuotaKey(a), a).toBe("2001:0db8:0000:0001::/64");
    }
    expect(ipQuotaKey("2001:db8:0:2::1")).toBe("2001:0db8:0000:0002::/64");
    expect(ipQuotaKey("2001:db8:1:1::1")).toBe("2001:0db8:0001:0001::/64");
    expect(ipQuotaKey("2001:db8::")).toBe("2001:0db8:0000:0000::/64");
    expect(ipQuotaKey("1:2:3:4:5:6:7::")).toBe("0001:0002:0003:0004::/64");
    expect(ipQuotaKey("::2:3:4:5:6:7:8")).toBe("0000:0002:0003:0004::/64");
    expect(ipQuotaKey("fe80::1%eth0")).toBe("fe80:0000:0000:0000::/64");
  });
  it("an IPv4-mapped address counts as its IPv4 address, dotted or in hex; near misses stay IPv6", () => {
    for (const a of ["::ffff:198.51.100.210", "::FFFF:C633:64D2", "0:0:0:0:0:ffff:c633:64d2", "0000:0000:0000:0000:0000:ffff:198.51.100.210"]) {
      expect(ipQuotaKey(a), a).toBe("198.51.100.210");
    }
    expect(ipQuotaKey("::ffff:0:0")).toBe("0.0.0.0");
    expect(ipQuotaKey("::fffe:c633:64d2")).toBe("0000:0000:0000:0000::/64");
    expect(ipQuotaKey("1::ffff:c633:64d2")).toBe("0001:0000:0000:0000::/64");
  });
  it("a value that is no address counts as given (trimmed)", () => {
    for (const a of ["unknown", "", "[2001:db8::1]", "1:2:3:4::5:6:7:8", "1:2:3:4:5:6:7::1.2.3.4", "::ffff:1.2.3.04"]) expect(ipQuotaKey(` ${a} `), a).toBe(a);
  });
});
