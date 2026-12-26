// Own domains of clinics (DOM-4 to DOM-6, 0426): looks at every name whose time has come and tells the database what it saw; site_domain_observe alone
// decides. DEL-2 auto-discovered `job` surface. Outside a clinic; logs counts and one code, never a name. One name's failure never stops the others.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { clinicSiteConfig, probeAnswer } from "../modules/public-site/hosts";
import { configuredAdapter, type DomainAdapter, ProviderError, stopped } from "../modules/public-site/domains/adapter";
import { type DueDomain, dueDomains, observeDomain } from "../modules/public-site/domains/db";
import { type DomainEyes, mockEyes, realEyes } from "../modules/public-site/domains/lookup";
import { logFailure } from "../lib/log";

const LOCAL_SECRET = "local-runs-only-no-page-answers-this";
export type SiteDomainsDeps = { adapter: DomainAdapter | null; eyes: DomainEyes; target: string; secret: string; control: () => Promise<boolean> };
export type SiteDomainsResult = { looked: number; active: number; failed: number; code: string | null };

/** null: SITE_DOMAIN_ADAPTER=off, nothing is looked at and active domains keep serving. */
export function siteDomainDeps(env: Partial<Record<string, string | undefined>> = process.env): SiteDomainsDeps | null {
  const c = clinicSiteConfig(env);
  if (c.adapter === "off") return null;
  const mock = c.adapter === "mock";
  const target = c.cnameTarget ?? `cname.${c.base}`, secret = c.probeSecret ?? LOCAL_SECRET;
  const eyes = mock ? mockEyes((name, nonce, row) => probeAnswer(secret, nonce, name, row)) : realEyes();
  return { adapter: configuredAdapter(env), eyes, target, secret, control: mock ? async () => true : () => controlAnswers(c.base) };
}

// Our own address through the same edge: when it does not answer, the fault is ours or the network's and no clinic's domain is judged.
async function controlAnswers(base: string): Promise<boolean> {
  try {
    const r = await fetch(`https://${base}/`, { redirect: "manual", signal: AbortSignal.timeout(5000) });
    return r.status < 500;
  } catch {
    return false;
  }
}

async function look(d: DueDomain, deps: SiteDomainsDeps, control: boolean): Promise<Record<string, unknown>> {
  const { adapter, eyes, target, secret } = deps;
  const facts: Record<string, unknown> = {};
  const provider = async (ask: () => Promise<unknown>, key: string) => {
    try {
      facts[key] = await ask();
    } catch (e) {
      facts.provider_error = e instanceof ProviderError ? `${e.kind}_${e.detail}`.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 60) : "retry_failed";
    }
  };
  const byHand = !d.provider_id || d.provider_id === "hand";
  if (d.state === "removed") {
    if (adapter && !byHand) await provider(() => adapter.remove(d.provider_id!), "deleted");
    return facts;
  }
  if (d.state === "waiting") return { proof: await eyes.proof(d.domain, d.proof) };
  facts.target = await eyes.target(d.name, target);
  if (adapter && d.provider_id !== "hand" && d.provider_due) await provider(async () => {
    if (!d.provider_id) return adapter.create(d.name);
    const f = await adapter.read(d.provider_id);
    // Again when somebody asked, or at most once an hour while the clinic's record is right.
    if (!stopped(f) || !(d.asked || d.restart && f.status !== "blocked" && facts.target === "yes")) return f;
    const again = await adapter.refresh(d.provider_id);
    facts.restarted = true; // only one that Cloudflare took: a lost call is tried in the next round
    return again;
  }, "provider");
  if (control) {
    const nonce = randomBytes(24).toString("base64url");
    const said = await eyes.probe(d.name, nonce, d.id);
    facts.probe = said !== null && said === probeAnswer(secret, nonce, d.name, d.id);
  }
  return facts;
}

export async function runSiteDomains(pool: pg.Pool, deps: SiteDomainsDeps | null = siteDomainDeps(), limit = 40): Promise<SiteDomainsResult> {
  const res: SiteDomainsResult = { looked: 0, active: 0, failed: 0, code: null };
  if (!deps) return res;
  const due = await dueDomains(pool, limit);
  if (due.length === 0) return res;
  const control = due.some((d) => d.state !== "waiting" && d.state !== "removed") ? await deps.control() : false;
  if (!control && due.some((d) => d.state === "active")) res.code = "control_failed";
  // lazy: one after another, about 5 s for a dead name, 40 a round; several at a time once there are more than a few hundred domains.
  for (const d of due) {
    try {
      const now = await observeDomain(pool, d.id, await look(d, deps, control));
      res.looked++;
      if (now === "active") res.active++;
      if (now === "failed") res.failed++;
    } catch (e) {
      res.code ??= "name_failed"; // control_failed says more: our own address is silent
      logFailure("site domains: name failed", e, { hostname: d.id }); // its id, never the name
    }
  }
  return res;
}
