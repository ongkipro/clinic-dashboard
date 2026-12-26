// Own domains (DOM-4, DOM-5, DOM-10): what a person may type, the Cloudflare adapter on recorded answers, the DNS look and the address guard of the
// probe. Nothing leaves the machine.
import { describe, expect, it } from "vitest";
import { cloudflareAdapter, configuredAdapter, factsOf, ProviderError } from "../../src/modules/public-site/domains/adapter";
import { isCloudflare, realEyes } from "../../src/modules/public-site/domains/lookup";
import { cleanDomain, records } from "../../src/modules/public-site/domains/rules";

const ID = "24c8c68e-bec2-49b6-868e-f06373780630";
const ZONE = "0".repeat(32);
// Shapes of developers.cloudflare.com (custom_hostnames get/create), read 2026-12-25, with invented names.
const recorded = (o: object) => ({ id: ID, hostname: "www.klinik-sintetis.test", ...o });
const created = recorded({ status: "pending", verification_errors: ["custom hostname does not CNAME to this zone."], ssl: { status: "initializing", validation_errors: [] } });

function wire(...answers: [number, unknown][]) {
  const sent: { url: string; method?: string; body?: string; auth: string | null }[] = [];
  const send = (async (url: string, init: RequestInit) => {
    sent.push({ url, method: init.method, body: init.body as string | undefined, auth: new Headers(init.headers).get("authorization") });
    const [status, body] = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { sent, cf: cloudflareAdapter({ zone: ZONE, token: "token-made-up-for-tests", fetch: send, base: "https://api.test" }) };
}

describe("Cloudflare adapter on recorded answers", () => {
  it("creates with HTTP validation and TLS 1.2, and reads the state", async () => {
    const w = wire([201, { success: true, result: created }]);
    expect(await w.cf.create("www.klinik-sintetis.test")).toEqual({ id: ID, status: "pending", ssl: "pending", reason: "cname_wrong" });
    expect(w.sent[0]).toMatchObject({ url: `https://api.test/zones/${ZONE}/custom_hostnames`, method: "POST", auth: "Bearer token-made-up-for-tests" });
    expect(JSON.parse(w.sent[0].body!)).toEqual({ hostname: "www.klinik-sintetis.test", ssl: { method: "http", type: "dv", settings: { min_tls_version: "1.2" } } });
  });
  it.each([
    [{ status: "active", ssl: { status: "active" } }, { status: "active", ssl: "active", reason: null }],
    [{ status: "active", ssl: { status: "pending_validation" } }, { status: "active", ssl: "pending", reason: "certificate" }],
    [{ status: "blocked", ssl: { status: "pending_validation" } }, { status: "blocked", ssl: "pending", reason: "blocked" }],
    [{ status: "active", ssl: { status: "pending_validation", validation_errors: [{ message: "CAA records block issuance for letsencrypt.org" }] } }, { status: "active", ssl: "pending", reason: "caa" }],
    [{ status: "active", ssl: { status: "pending_validation", validation_errors: [{ message: "SERVFAIL looking up CAA for app.example.com" }] } }, { status: "active", ssl: "pending", reason: "dns_error" }],
    [{ status: "moved", ssl: { status: "active" } }, { status: "moved", ssl: "active", reason: "cname_wrong" }],
    [{ status: "pending_deletion", ssl: { status: "active" } }, { status: "gone", ssl: "active", reason: null }],
    [{ status: "active", ssl: { status: "validation_timed_out" } }, { status: "active", ssl: "failed", reason: "certificate" }],
  ])("%j", (h, want) => expect(factsOf(recorded(h))).toEqual({ id: ID, ...want }));
  it("takes over a name that a run before a crash had made already", async () => {
    const w = wire([409, { success: false, errors: [{ code: 1406 }] }], [200, { result: [recorded({ status: "active", ssl: { status: "active" } })] }]);
    expect((await w.cf.create("www.klinik-sintetis.test")).status).toBe("active");
  });
  it("starts a name again that its last holder left stopped", async () => {
    const w = wire([409, { success: false, errors: [{ code: 1406 }] }], [200, { result: [recorded({ status: "blocked", ssl: { status: "pending_validation" } })] }], [200, { result: created }]);
    expect((await w.cf.create("www.klinik-sintetis.test")).status).toBe("pending");
    expect(w.sent.map((x) => x.method)).toEqual(["POST", "GET", "PATCH"]);
  });
  it("starts a moved name again with the settings it was made with", async () => {
    const w = wire([200, { result: created }], [404, {}]);
    expect((await w.cf.refresh(ID)).status).toBe("pending");
    expect(w.sent[0]).toMatchObject({ url: `https://api.test/zones/${ZONE}/custom_hostnames/${ID}`, method: "PATCH" });
    expect(JSON.parse(w.sent[0].body!)).toEqual({ ssl: { method: "http", type: "dv", settings: { min_tls_version: "1.2" } } });
    expect((await w.cf.refresh(ID)).status).toBe("gone");
  });
  it("429 and 5xx come again later; a refused token or a full zone is for a person; neither repeats what was sent", async () => {
    for (const [status, kind] of [[429, "retry"], [503, "retry"], [403, "refused"]] as const) {
      const e = await wire([status, { errors: [{ code: 10000, message: "token-made-up-for-tests" }] }]).cf.read(ID).catch((x) => x);
      expect(e).toBeInstanceOf(ProviderError);
      expect(e.kind).toBe(kind);
      expect(String(e)).not.toContain("made-up");
    }
  });
  it("an answer without a hostname in it comes again later", async () => {
    await expect(wire([200, { success: true, result: null }]).cf.read(ID)).rejects.toMatchObject({ kind: "retry", detail: "answer" });
    await expect(wire([201, "cut off"]).cf.create("www.klinik-sintetis.test")).rejects.toMatchObject({ kind: "retry", detail: "answer" });
  });
  it("a delete is done when Cloudflare no longer knows the name", async () => {
    expect(await wire([404, { success: false }]).cf.remove(ID)).toBe(true);
    expect(await wire([200, { result: { id: ID } }]).cf.remove(ID)).toBe(true);
    expect((await wire([404, {}]).cf.read(ID)).status).toBe("gone");
  });
  it("off and by hand make no caller; cloudflare without its token stops", () => {
    const env = { NODE_ENV: "test", CLINIC_CNAME_TARGET: "cname.klinikmu.test", SITE_PROBE_SECRET: "x".repeat(32) };
    expect(configuredAdapter({ ...env, SITE_DOMAIN_ADAPTER: "off" })).toBeNull();
    expect(configuredAdapter({ ...env, SITE_DOMAIN_ADAPTER: "manual" })).toBeNull();
    expect(() => configuredAdapter({ ...env, SITE_DOMAIN_ADAPTER: "cloudflare" })).toThrow(/CF_SAAS/);
  });
});

describe("DNS and the probe's address guard", () => {
  const no = Object.assign(new Error(), { code: "ENODATA" }), bad = Object.assign(new Error(), { code: "ESERVFAIL" });
  const dns = (o: { txt?: string[][] | Error; cname?: string[] | Error; a?: string[] | Error; aaaa?: string[] | Error }) => {
    const say = <T,>(v: T | Error | undefined) => async () => { if (v === undefined) throw no; if (v instanceof Error) throw v; return v; };
    return realEyes({ resolveTxt: say(o.txt), resolveCname: say(o.cname), resolve4: say(o.a), resolve6: say(o.aaaa) } as never);
  };
  it("the proof must be this clinic's own value, also when the name server splits it", async () => {
    expect(await dns({ txt: [["klinikmu-site=", "abc"], ["v=spf1"]] }).proof("x.test", "abc")).toBe("yes");
    expect(await dns({ txt: [["klinikmu-site=lain"]] }).proof("x.test", "abc")).toBe("no");
    expect(await dns({}).proof("x.test", "abc")).toBe("no");
    expect(await dns({ txt: bad }).proof("x.test", "abc")).toBe("error");
  });
  it("our CNAME or a flattened record is right; another server is not", async () => {
    expect(await dns({ cname: ["CNAME.klinikmu.test."] }).target("www.x.test", "cname.klinikmu.test")).toBe("yes");
    expect(await dns({ a: ["104.16.1.1"] }).target("x.test", "cname.klinikmu.test")).toBe("yes");
    expect(await dns({ cname: ["toko.lain.test"], a: ["104.16.1.1"] }).target("www.x.test", "cname.klinikmu.test")).toBe("no");
    expect(await dns({ cname: ["toko.lain.test"], a: bad, aaaa: bad }).target("www.x.test", "cname.klinikmu.test")).toBe("no"); // points elsewhere, whatever that name answers
    expect(await dns({ a: ["203.0.113.9"] }).target("x.test", "cname.klinikmu.test")).toBe("no");
    // Half an answer is no answer: the page must not say "not pointed to us" while the name server is out of order.
    expect(await dns({ a: bad }).target("x.test", "cname.klinikmu.test")).toBe("error");
    expect(await dns({ cname: bad }).target("www.x.test", "cname.klinikmu.test")).toBe("error");
  });
  it.each(["127.0.0.1", "10.0.0.8", "169.254.169.254", "::1", "203.0.113.9"])("no connection to %s", async (ip) => {
    expect(isCloudflare(ip)).toBe(false);
    expect(await dns(ip.includes(":") ? { aaaa: [ip] } : { a: [ip] }).probe("x.test", "n".repeat(20), "row")).toBeNull();
    expect(await dns(ip.includes(":") ? { a: ["104.16.1.1"], aaaa: [ip] } : { a: ["104.16.1.1", ip] }).probe("x.test", "n".repeat(20), "row")).toBeNull(); // one bad address is enough
  });
});

describe("what a person types", () => {
  it.each([
    ["https://www.KlinikAnda.co.id/tentang?x=1", "klinikanda.co.id"], [" klinikanda.com. ", "klinikanda.com"], ["klinik-anda.id", "klinik-anda.id"],
    ["co.id", null], ["klinikmu.id", null], ["cabang.klinikmu.com", null], ["192.168.1.1", null], ["localhost", null], ["klinik anda.com", null], ["dr@klinik.com", null], ["", null],
  ])("%s is %s", (typed, want) => expect(cleanDomain(typed)).toBe(want));
  it("the proof comes first, and the bare domain is written as @", () => {
    expect(records("klinikanda.co.id", ["klinikanda.co.id", "www.klinikanda.co.id"], "abc", "cname.klinikmu.id").map((r) => [r.type, r.name, r.value])).toEqual([
      ["TXT", "_klinikmu", "klinikmu-site=abc"], ["CNAME", "@", "cname.klinikmu.id"], ["CNAME", "www", "cname.klinikmu.id"]]);
  });
});
