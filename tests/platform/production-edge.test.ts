// Production edge (HYG-AUDIT-79, ARCH-3): the traefik.* labels on `app` (deploy/production/compose.yaml) only reference middlewares and
// TLS options the dynamic files define, and keep the per-host rules. Text checks (no YAML dependency); the behaviour is drilled
// against a real Traefik by deploy/production/traefik/edge-drill.sh.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(import.meta.dirname, "../..", p), "utf8");
const compose = read("deploy/production/compose.yaml");
const edge = read("deploy/production/traefik/klinikmu-edge.yaml");
const vendorAllow = read("deploy/production/traefik/vendor-allow.example.yaml");

const labels = new Map(
  [...compose.matchAll(/^ {6}- (traefik\.[^=\s]+)=(.+)$/gm)].map((m) => [m[1], m[2]] as [string, string]),
);
const router = (name: string, key: string) => labels.get(`traefik.http.routers.${name}.${key}`);
const routers = [...new Set([...labels.keys()].flatMap((k) => k.match(/^traefik\.http\.routers\.([^.]+)\./)?.[1] ?? []))];
// Names defined under a top-level section's map at four spaces (http.middlewares.<name>, tls.options.<name>).
const defined = (doc: string, section: string) => {
  const start = doc.indexOf(`\n  ${section}:\n`);
  if (start < 0) return [];
  const rest = doc.slice(start + section.length + 5);
  const end = rest.search(/\n(?! {4}|\s*\n|\s*#)/);
  return [...(end < 0 ? rest : rest.slice(0, end)).matchAll(/^ {4}([a-z0-9-]+):$/gm)].map((m) => m[1]);
};
const fileMiddlewares = [...defined(edge, "middlewares"), ...defined(vendorAllow, "middlewares")];

describe("production edge labels", () => {
  it("defines five https routers and two redirects, all on the app service; the named hosts come before the clinics' catch-all", () => {
    expect(routers.sort()).toEqual(["klinikmu-app", "klinikmu-app-http", "klinikmu-booking", "klinikmu-clinics", "klinikmu-site", "klinikmu-vendor", "klinikmu-vendor-http"]);
    for (const r of routers) {
      expect(router(r, "service")).toBe("klinikmu-app");
      expect(router(r, "priority")).toBe(r === "klinikmu-clinics" ? "10" : "1000");
      expect(router(r, "entrypoints")).toBe(r.endsWith("-http") ? "http" : "https");
      if (r === "klinikmu-app" || r === "klinikmu-vendor") expect(router(r, "tls.certresolver")).toBe("letsencrypt");
    }
    expect(labels.get("traefik.enable")).toBe("true");
    expect(labels.get("traefik.http.services.klinikmu-app.loadbalancer.server.port")).toBe("3000");
  });

  it("references only middlewares and TLS options the dynamic files define", () => {
    const refs = routers.flatMap((r) => (router(r, "middlewares") ?? "").split(",").filter(Boolean));
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(ref).toMatch(/^[a-z0-9-]+@file$/);
      expect(fileMiddlewares).toContain(ref.replace(/@file$/, ""));
    }
    expect(defined(edge, "options")).toEqual(["default", "staff", "booking-aop"]);
    expect(router("klinikmu-booking", "tls.options")).toBe("booking-aop@file");
    expect(router("klinikmu-site", "tls.options")).toBe("booking-aop@file");
    for (const r of ["klinikmu-app", "klinikmu-vendor"]) expect(router(r, "tls.options"), r).toBe("staff@file");
    expect(routers.filter((r) => router(r, "tls.options")).sort()).toEqual(["klinikmu-app", "klinikmu-booking", "klinikmu-site", "klinikmu-vendor"]);
  });

  it("keeps the per-host rules: allowlist before rate limit, mTLS on the booking host, redirects only on port 80", () => {
    expect(router("klinikmu-booking", "rule")).toBe("Host(`klinikmu.id`)");
    expect(router("klinikmu-booking", "middlewares")).toBe("cloudflare-only@file,booking-ratelimit@file");
    expect(router("klinikmu-vendor", "rule")).toBe("Host(`vendor.klinikmu.com`)");
    expect(router("klinikmu-vendor", "middlewares")).toBe("vendor-allow@file,vendor-ratelimit@file");
    expect(router("klinikmu-app", "rule")).toBe("Host(`app.klinikmu.com`)");
    expect(router("klinikmu-app", "middlewares")).toBe("app-ratelimit@file");
    expect(router("klinikmu-app-http", "middlewares")).toBe("redirect-to-https@file");
    expect(router("klinikmu-vendor-http", "middlewares")).toBe("redirect-to-https@file");
    expect(edge).toMatch(/booking-aop:\n(?: {6}.+\n)*? {8}clientAuthType: RequireAndVerifyClientCert/);
    expect(edge).toContain("- /traefik/aop/klinikmu-aop-ca.pem");
    expect(edge).toMatch(/\n {4}staff:\n {6}minVersion: VersionTLS12\n {6}sniStrict: true\n/);
  });

  // spec/08-DOMAIN-ROUTING.md, Proxy rules at the origin: a rule without Host() takes the TLS option named `default`, so that one must ask for our client certificate.
  it("clinics' addresses: one catch-all behind Cloudflare's ranges and the client certificate; variables for app and worker", () => {
    expect(router("klinikmu-clinics", "rule")).toBe("PathPrefix(`/`)");
    expect(router("klinikmu-clinics", "middlewares")).toBe("cloudflare-only@file,booking-ratelimit@file");
    expect(router("klinikmu-clinics", "tls")).toBe("true");
    expect(router("klinikmu-clinics", "tls.options")).toBeUndefined();
    expect(edge).toMatch(/\n {4}default:\n {6}minVersion: VersionTLS12\n {6}sniStrict: false\n {6}clientAuth:\n {8}caFiles:\n {10}- \/traefik\/aop\/klinikmu-aop-ca\.pem\n {8}clientAuthType: RequireAndVerifyClientCert\n/);
    expect(edge).toMatch(/\n {6}defaultCertificate:\n {8}certFile: \/traefik\/origin\/klinikmu-id\.pem\n/);
    const staging = read("deploy/staging/compose.yaml");
    for (const [doc, base] of [[compose, "klinikmu.id"], [staging, "${CLINIC_SITE_DOMAIN:?}"]]) {
      expect(doc.split(`\n      CLINIC_SITE_DOMAIN: ${base}\n`)).toHaveLength(3); // app and worker
      expect(doc.match(/\n {6}SITE_DOMAIN_ADAPTER: \$\{SITE_DOMAIN_ADAPTER:-off\}\n/g)).toHaveLength(2);
      expect(doc.match(/\n {6}SITE_PROBE_SECRET: \$\{SERVICE_BASE64_64_SITEPROBE\}\n/g)).toHaveLength(2);
    }
  });

  // HYG-AUDIT-100 (a): the site endpoint keys its quota on cf-connecting-ip, so its host is reachable only through this account's
  // Cloudflare zone. The domain is configuration (DEC-219): unset, the router names a host that can never resolve.
  it("only the worker may hold the Cloudflare token for own domains, in production and staging", () => {
    for (const f of ["production", "staging"]) {
      const services = read(`deploy/${f}/compose.yaml`).split(/^ {2}(?=[a-z-]+:$)/m);
      expect(services.filter((s) => s.includes("CF_SAAS_")).map((s) => s.split(":")[0])).toEqual(["worker"]);
      expect(services.find((s) => s.startsWith("worker:"))).toMatch(/CF_SAAS_ZONE_ID: .+\n {6}CF_SAAS_TOKEN: /);
    }
  });
  it("puts SITE_HOST behind Cloudflare's ranges and the origin-pull certificate, like the booking host", () => {
    expect(router("klinikmu-site", "rule")).toBe("Host(`${SITE_HOST:-site.invalid}`)");
    expect(router("klinikmu-site", "middlewares")).toBe("cloudflare-only@file,booking-ratelimit@file");
    expect(router("klinikmu-site", "tls")).toBe("true");
    expect(router("klinikmu-site", "tls.certresolver")).toBeUndefined();
    expect(routers.filter((r) => r.startsWith("klinikmu-site"))).toEqual(["klinikmu-site"]); // no port-80 router
    expect(edge).toMatch(/\n {4}- certFile: \/traefik\/origin\/klinikmu-site\.pem\n {6}keyFile: \/traefik\/origin\/klinikmu-site\.key\n/);
    expect(compose).toMatch(/\n {6}SITE_HOST: \$\{SITE_HOST:-\}\n/);
  });

  it("README.md: the go-live check expects the booking root's 404, which the application always answers (HYG-AUDIT-119)", () => {
    const readme = read("deploy/production/README.md").replace(/\s+/g, " ");
    expect(readme).toMatch(/`https:\/\/klinikmu\.id\/` through Cloudflare \(404 with `x-host-policy: refused`/);
    expect(readme).not.toMatch(/`https:\/\/klinikmu\.id\/` through Cloudflare \(200\)/);
  });

  it("serves klinikmu.id the file-provided Cloudflare Origin CA certificate, never an ACME one", () => {
    expect(router("klinikmu-booking", "tls")).toBe("true");
    expect(router("klinikmu-booking", "tls.certresolver")).toBeUndefined();
    expect(edge).toMatch(
      /\n {2}certificates:\n {4}- certFile: \/traefik\/origin\/klinikmu-id\.pem\n {6}keyFile: \/traefik\/origin\/klinikmu-id\.key\n/,
    );
  });

  it("carries a Cloudflare range snapshot younger than 120 days (re-fetch ips-v4 / ips-v6 and update the date)", () => {
    const fetched = edge.match(/ips-v4 and \/ips-v6 on (\d{4}-\d{2}-\d{2})/)?.[1];
    expect(fetched).toBeDefined();
    const ageDays = (Date.now() - Date.parse(`${fetched}T00:00:00Z`)) / 86_400_000;
    expect(ageDays).toBeGreaterThanOrEqual(0);
    expect(ageDays).toBeLessThan(120);
  });

  it("matches the TCP peer only, trusts no forwarded header, and adds no security headers (src/proxy.ts sets them)", () => {
    const code = (s: string) => s.replace(/#.*$/gm, "");
    for (const doc of [code(edge), code(vendorAllow)]) {
      expect(doc).not.toMatch(/ipStrategy|forwardedHeaders|trustedIPs|insecure|headers:|0\.0\.0\.0\/0|::\/0/);
    }
    expect(code(compose)).not.toMatch(/ipStrategy|forwardedHeaders|trustedIPs|insecure|\.headers\./);
    expect(code(edge)).toMatch(/requestHeaderName: Cf-Connecting-Ip/); // booking only, behind cloudflare-only + AOP
    expect(code(edge).match(/requestHeaderName/g)).toHaveLength(1);
  });

  it("reaches the app on the proxy-only network, never the database network", () => {
    expect(labels.get("traefik.docker.network")).toBe("klinikmu-edge");
    expect(compose.match(/networks: \[default, klinikmu-production, klinikmu-edge\]/g)).toHaveLength(1);
    expect(compose).toMatch(/\n {2}klinikmu-edge:\n {4}external: true/);
  });
});
