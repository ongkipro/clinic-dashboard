// What the worker sees from outside: the TXT proof, where a name points, and whether our own page answers over HTTPS (DOM-4, DOM-5). A clinic
// chooses the name, so the probe connects only to addresses of Cloudflare, only to port 443, with the certificate checked and no redirect.
import { Resolver } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIPv6 } from "node:net";
import { proofName, proofValue } from "./rules";

export type Seen = "yes" | "no" | "error"; // error: the name server did not answer properly
export interface DomainEyes {
  proof(domain: string, proof: string): Promise<Seen>;
  target(name: string, target: string): Promise<Seen>;
  /** The answer of /.well-known/klinikmu-site on that host, or null. `row`: only the made-up eyes answer with it. */
  probe(name: string, nonce: string, row: string): Promise<string | null>;
}

// https://www.cloudflare.com/ips-v4 and ips-v6, read 2026-12-25; the same list guards the origin (deploy/production/traefik).
export const CLOUDFLARE_RANGES = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
  "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];
const ranges = new BlockList();
for (const r of CLOUDFLARE_RANGES) ranges.addSubnet(r.split("/")[0], Number(r.split("/")[1]), r.includes(":") ? "ipv6" : "ipv4");
export const isCloudflare = (ip: string) => ranges.check(ip, isIPv6(ip) ? "ipv6" : "ipv4");

const NOTHING = new Set(["ENODATA", "ENOTFOUND"]);
type Dns = Pick<Resolver, "resolveTxt" | "resolveCname" | "resolve4" | "resolve6">;

export function realEyes(dns: Dns = new Resolver({ timeout: 3000, tries: 2 })): DomainEyes {
  const ask = async <T>(q: Promise<T[]>): Promise<T[] | "error"> => q.catch((e: { code?: string }) => (NOTHING.has(e.code ?? "") ? [] : ("error" as const)));
  const addresses = async (name: string) => {
    const [a, b] = await Promise.all([ask(dns.resolve4(name)), ask(dns.resolve6(name))]);
    const ips = [...(a === "error" ? [] : a), ...(b === "error" ? [] : b)];
    return ips.length === 0 && (a === "error" || b === "error") ? ("error" as const) : ips;
  };
  return {
    async proof(domain, proof) {
      const r = await ask(dns.resolveTxt(proofName(domain)));
      return r === "error" ? "error" : r.some((parts) => parts.join("").trim() === proofValue(proof)) ? "yes" : "no";
    },
    async target(name, target) {
      const c = await ask(dns.resolveCname(name));
      if (c !== "error" && c.some((x) => x.toLowerCase().replace(/\.$/, "") === target)) return "yes";
      if (c !== "error" && c.length > 0) return "no"; // it points to another name, whether that one answers or not
      // A flattened or proxied record shows only addresses of Cloudflare; whether they lead to us is what the probe proves.
      const ips = await addresses(name);
      return ips === "error" || ips.length === 0 && c === "error" ? "error" : ips.length > 0 && ips.every(isCloudflare) ? "yes" : "no";
    },
    async probe(name, nonce) {
      const ips = await addresses(name);
      if (ips === "error" || ips.length === 0 || !ips.every(isCloudflare)) return null;
      return ask1k(name, nonce, ips[0]); // the checked address itself, so a second answer of the name server changes nothing
    },
  };
}

function ask1k(name: string, nonce: string, ip: string): Promise<string | null> {
  return new Promise((done) => {
    const req = request({ host: ip, port: 443, servername: name, agent: false, signal: AbortSignal.timeout(5000), path: `/.well-known/klinikmu-site?n=${encodeURIComponent(nonce)}`,
      headers: { host: name, "user-agent": "klinikmu-site-check", accept: "text/plain" } }, (res) => {
      let body = "";
      if (res.statusCode !== 200) { res.destroy(); return done(null); }
      res.setEncoding("utf8");
      res.on("data", (c: string) => { body += c; if (body.length > 1024) { res.destroy(); done(null); } });
      res.on("end", () => done(body.trim()));
      res.on("error", () => done(null));
    });
    req.on("error", () => done(null));
    req.end();
  });
}

/** Local runs and tests: nothing leaves the machine. "belum" never has its records, "rusak" has them but its page does not open. */
export function mockEyes(answer: (name: string, nonce: string, row: string) => string): DomainEyes {
  return {
    proof: async (d) => (/belum/.test(d) ? "no" : "yes"),
    target: async (n) => (/belum/.test(n) ? "no" : "yes"),
    probe: async (n, nonce, row) => (/rusak/.test(n) ? null : answer(n, nonce, row)),
  };
}
