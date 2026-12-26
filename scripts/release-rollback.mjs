#!/usr/bin/env node
// Application-only rollback (RELEASE.md "Rollback procedure", owner gate 9, HYG-AUDIT-75). It never changes the schema or the data:
// migrations are expand-only, so a previous image runs on the current schema. The redeploy does run that image's migrate step, which
// connects to the database, applies and reverts no migration, and re-sets the login roles' passwords (src/db/migrate.ts and
// deploy/staging/roles.sh, HYG-AUDIT-113). A database restore is a separate, owner-approved last resort.
//
//   node scripts/release-rollback.mjs plan
//   node scripts/release-rollback.mjs rollback --to <commit> [--execute]   # Release 2+: Coolify redeploys a previous image
//   node scripts/release-rollback.mjs stop [--execute]                      # Release 1: no previous image; stop the application
//
// Without --execute it only reads and prints. Configuration comes from the environment (ARCH-9, no host in the code):
//   COOLIFY_URL       Coolify base URL over https (the API is <COOLIFY_URL>/api/v1)
//   COOLIFY_APP_UUID  the application (the compose stack: app, worker, migrate share one image)
//   COOLIFY_TOKEN     API token with deploy permission (or name another variable with --token-env NAME)
//   HEALTH_URL        app base URL; required for rollback --execute: /api/health and /api/health/db must answer 200
// Coolify API (v4.7, openapi.json): GET /applications/{uuid}, GET /applications/{uuid}/rollback-images, POST /applications/{uuid}/rollback
// {commit}, POST /applications/{uuid}/stop, GET /deployments/{uuid}. The spec types statuses as plain strings: the deployment values
// (finished, failed, cancelled-by-user) come from Coolify's source, the application ones (running:healthy, exited:*) from the staging
// drill of 2026-12-06. An unknown value keeps polling until the limit, so the script fails closed.
// After it: take a fresh pgBackRest full backup on the database host and record the incident in BUILD-LOG.md (OBSERVABILITY.md).
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FINAL = new Set(["finished", "failed", "cancelled", "cancelled-by-user"]);
const TIMEOUT = 15_000; // per request, so a hung connection cannot outlast the waits below

export function client({ url, token, fetch = globalThis.fetch }) {
  if (!/^https:\/\//.test(url)) throw new Error("COOLIFY_URL must be https (the bearer token must not travel in clear text)");
  const base = `${url.replace(/\/+$/, "")}/api/v1`;
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> HTTP ${res.status}: ${text.slice(0, 200)}`);
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`${method} ${path} -> not JSON (a proxy page?): ${text.slice(0, 80)}`);
    }
  };
}

const tagsOf = (list) => (Array.isArray(list?.images) ? list.images : []).filter((i) => typeof i?.tag === "string");

// The commit must be one of the images Coolify can redeploy, and not the running one. A short hash must match exactly one tag.
export function pickImage(list, to) {
  const images = tagsOf(list);
  const hits = images.filter((i) => to.length >= 7 && i.tag.startsWith(to));
  if (hits.length !== 1) {
    const tags = images.map((i) => `${i.tag.slice(0, 12)}${i.is_current ? " (current)" : ""}`).join(", ") || "none";
    throw new Error(`${to} ${hits.length ? "is ambiguous" : "is not a rollback image"}; available: ${tags}`);
  }
  if (hits[0].is_current || hits[0].tag === list.current) throw new Error(`${hits[0].tag.slice(0, 12)} is already running`);
  return hits[0].tag;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A few transient errors (502 from the proxy, a reset) do not abort the poll: the deployment keeps running server-side, and an
// operator who re-ran the command after an abort would queue a second rollback.
export async function waitDeployment(api, id, { every = 10_000, limit = 1_800_000, errors = 3, log = console.log, now = Date.now } = {}) {
  for (let end = now() + limit, failed = 0; ; ) {
    let status;
    try {
      status = (await api("GET", `/deployments/${id}`)).status;
      failed = 0;
    } catch (e) {
      if (++failed > errors) throw new Error(`${e.message} (deployment ${id} may still be running: check Coolify before retrying)`);
    }
    if (FINAL.has(status)) return status;
    if (now() >= end) throw new Error(`deployment ${id} still ${status ?? "unknown"} after ${limit / 60_000} min`);
    if (status) log(`  deployment ${id}: ${status}`);
    await sleep(every);
  }
}

// Coolify's status lags the deployment (the drill read running:healthy, then running:starting about a minute after the deployment
// finished): the target image must be current, and running:healthy must hold for the whole settle window.
export async function waitSettled(api, app, tag, { every = 5_000, settle = 180_000, limit = 600_000, now = Date.now } = {}) {
  for (let end = now() + limit, since = 0; ; ) {
    const [{ status = "" }, { current }] = await Promise.all([api("GET", app), api("GET", `${app}/rollback-images`)]);
    if (current !== tag) since = 0;
    else since = status === "running:healthy" ? since || now() : 0;
    if (since && now() - since >= settle) return;
    if (now() >= end) throw new Error(`after the rollback: running ${String(current).slice(0, 12)}, ${status}; not healthy on ${tag.slice(0, 12)} for ${settle / 1000} s`);
    await sleep(every);
  }
}

export async function waitHealthy(healthUrl, { fetch = globalThis.fetch, every = 5_000, limit = 180_000, now = Date.now } = {}) {
  const urls = ["/api/health", "/api/health/db"].map((p) => healthUrl.replace(/\/+$/, "") + p);
  for (let end = now() + limit; ; ) {
    const codes = await Promise.all(urls.map((u) => fetch(u, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT) }).then((r) => r.status, () => 0)));
    if (codes.every((c) => c === 200)) return;
    if (now() >= end) throw new Error(`health not 200 after the rollback (${urls.join(", ")}: ${codes.join("/")})`);
    await sleep(every);
  }
}

export async function run(argv, env, { fetch = globalThis.fetch, log = console.log, waits = {} } = {}) {
  const [cmd, ...rest] = argv;
  const flag = (n) => rest.includes(n);
  const opt = (n) => (rest.indexOf(n) >= 0 ? rest[rest.indexOf(n) + 1] : undefined);
  if (!["plan", "rollback", "stop"].includes(cmd)) throw new Error("usage: release-rollback.mjs plan | rollback --to <commit> [--execute] | stop [--execute]");
  const tokenEnv = opt("--token-env") ?? "COOLIFY_TOKEN";
  const execute = flag("--execute");
  const need = ["COOLIFY_URL", "COOLIFY_APP_UUID", tokenEnv, ...(cmd === "rollback" && execute ? ["HEALTH_URL"] : [])];
  const missing = need.filter((k) => !env[k]);
  if (missing.length) throw new Error(`missing environment: ${missing.join(", ")}`);
  const api = client({ url: env.COOLIFY_URL, token: env[tokenEnv], fetch });
  const app = `/applications/${env.COOLIFY_APP_UUID}`;
  const info = await api("GET", app);
  const images = await api("GET", `${app}/rollback-images`);
  log(`application ${info.name ?? env.COOLIFY_APP_UUID}: status ${info.status}, running ${String(images.current ?? info.git_commit_sha).slice(0, 12)}`);
  log(`rollback images: ${tagsOf(images).map((i) => i.tag.slice(0, 12) + (i.is_current ? "*" : "")).join(", ") || "none"}`);
  if (cmd === "plan") return 0;

  if (cmd === "stop") {
    // Coolify stops every service of the application: a database defined in the same application stops too (its volume stays).
    if (!execute) return log("dry run: would stop every service of this application (RELEASE.md: PostgreSQL runs as a separate resource)"), 0;
    // docker_cleanup=false: a cleanup at the disk threshold could prune the images a later rollback needs.
    log((await api("POST", `${app}/stop?docker_cleanup=false`)).message ?? "stop requested");
    for (let i = 0; i < (waits.stopPolls ?? 30); i++) {
      await sleep(waits.stopEvery ?? 10_000);
      const s = (await api("GET", app)).status ?? "";
      if (/^exited/.test(s)) return log(`stopped (${s})`), 0;
    }
    throw new Error("application did not reach exited");
  }

  const to = opt("--to");
  if (!to) throw new Error("rollback needs --to <commit> (RELEASE.md Rollback-Ref)");
  const tag = pickImage(images, to);
  if (!execute) return log(`dry run: would roll back to ${tag}`), 0;
  const { deployment_uuid: id } = await api("POST", `${app}/rollback`, { commit: tag });
  if (!id) throw new Error("Coolify returned no deployment_uuid");
  log(`rollback to ${tag.slice(0, 12)} queued as deployment ${id}`);
  const status = await waitDeployment(api, id, { log, ...waits.deployment });
  if (status !== "finished") throw new Error(`deployment ${id} ${status}`);
  await waitSettled(api, app, tag, waits.settled);
  await waitHealthy(env.HEALTH_URL, { fetch, ...waits.health });
  log(`rolled back to ${tag.slice(0, 12)}: current image, running:healthy, health 200. Next: pgBackRest full backup, BUILD-LOG.md entry.`);
  return 0;
}

const self = (() => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (self) {
  run(process.argv.slice(2), process.env).then(
    (code) => process.exit(code),
    (e) => (console.error(`release-rollback: ${e.message}`), process.exit(1)),
  );
}
