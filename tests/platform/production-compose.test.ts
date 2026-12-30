// deploy/production (HYG-AUDIT-76): the production definition keeps PostgreSQL in its own Coolify resource and carries no staging
// value. Text checks (no YAML dependency); the full stack was drilled locally (BUILD-LOG.md 2026-12-07) and the backup job runs in
// the restore drill (backup.test.ts, RUN_BACKUP_DRILL).
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPoolLimits } from "../../src/db/rls/share";

const read = (p: string) => readFileSync(join(import.meta.dirname, "../..", p), "utf8");
const code = (s: string) => s.replace(/^[ \t]*#.*\n/gm, ""); // without comment lines
const db = code(read("deploy/production/database.compose.yaml"));
const app = code(read("deploy/production/compose.yaml"));
const services = (s: string) => [...s.matchAll(/^ {2}([a-z-]+):$/gm)].map((m) => m[1]);

describe("production compose", () => {
  it("runs PostgreSQL alone in the database resource, unpublished, with default durability and WAL archiving", () => {
    expect(services(db.slice(0, db.indexOf("\nnetworks:")))).toEqual(["postgres"]);
    expect(db).toContain("build: ops/pgbackrest");
    expect(db).not.toMatch(/^\s*ports:/m);
    expect(db).not.toMatch(/fsync|synchronous_commit|full_page_writes/);
    expect(db).toMatch(/klinikmu-production:\n\s+aliases: \[klinikmu-db\]/);
    expect(db).toMatch(/networks:\n {2}klinikmu-production:\n {4}external: true/);
    expect(db).toMatch(/POSTGRES_PASSWORD: \$\{DB_OWNER_PASSWORD:\?\}/);
  });

  // PostgreSQL writes a refused row whole into its log (DETAIL: name, birth date of a patient) unless the verbosity is terse.
  it("keeps refused rows out of the server log, production and staging", () => {
    const setting = /command: \["postgres",(?: "-c", "[^"]+",)* "-c", "log_error_verbosity=terse"[,\]]/;
    const service = (s: string) => s.slice(s.indexOf("\n  postgres:"), s.indexOf("restart: unless-stopped"));
    expect(service(db)).toMatch(setting);
    expect(service(code(read("deploy/staging/compose.yaml")))).toMatch(setting);
  });

  // Each pool opens up to its max; a release may run the old and the new container side by side. A new or larger pool turns this red.
  it("lets PostgreSQL accept every connection the pools may open, twice, and ten more", () => {
    const src = join(import.meta.dirname, "../../src");
    const sizes = globSync("**/*.{ts,tsx}", { cwd: src })
      .filter((f) => f !== "db/rls/pool.ts")
      .flatMap((f) => {
        const text = read(`src/${f}`).replace(/(^|\s)(\/\/|\*|\/\*).*$/gm, "");
        const pools = [...text.matchAll(/\bopenAppPool\(|new pg\.Pool\(/g)].length;
        const max = f === "modules/org/context/store.ts" ? [appPoolLimits(undefined).max] : [...text.matchAll(/connectionString: .*?\bmax: (\d+)/g)].map((m) => Number(m[1]));
        expect(max, f).toHaveLength(pools); // a pool without a size of its own has the default of pg, which nobody counted
        return max;
      });
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(51);
    expect(app).toContain("APP_POOL_MAX: ${APP_POOL_MAX:-}");
    const allowed = Number(/"max_connections=\$\{DB_MAX_CONNECTIONS:-(\d+)\}"/.exec(db)?.[1]);
    expect(allowed).toBeGreaterThanOrEqual(2 * 51 + 10);
  });

  // Every pool of the application takes the row out of the error too (tests/rls/refused-row.test.ts).
  it("opens no pool that hands a refused row on", () => {
    const bare = globSync("src/**/*.{ts,tsx}", { cwd: join(import.meta.dirname, "../..") })
      .filter((f) => read(f).replace(/withoutRows\(new pg\.Pool\(/g, "").includes("new pg.Pool("));
    expect(bare).toEqual([]);
  });

  it("keeps the application resource free of a database and of staging values", () => {
    expect(services(app.slice(0, app.indexOf("\nnetworks:")))).toEqual(["migrate", "app", "worker"]);
    expect(app).not.toMatch(/^\s*ports:/m);
    expect(app).not.toMatch(/stg[.-]|staging\/kek|SERVICE_PASSWORD_|\bpostgres:5432/);
    expect(app.match(/DEPLOY_ENV: (\w+)/g)).toEqual(Array(3).fill("DEPLOY_ENV: production"));
    for (const url of app.match(/postgres:\/\/[^\s]+/g) ?? []) expect(url).toMatch(/@klinikmu-db:5432\/clinic_dashboard$/);
    // HYG-AUDIT-77: app and worker both get the clinic_executor login that roles.sh provisions, never an optional value.
    expect(app.match(/EXECUTOR_DATABASE_URL: .+/g)).toEqual(
      Array(2).fill("EXECUTOR_DATABASE_URL: postgres://clinic_executor_login:${EXECUTOR_DB_PASSWORD:?}@klinikmu-db:5432/clinic_dashboard"),
    );
    expect(app).toContain("EXECUTOR_DB_PASSWORD: ${EXECUTOR_DB_PASSWORD:?}");
    expect(app.match(/networks: \[default, klinikmu-production\]/g)).toHaveLength(2); // migrate, worker
    expect(app.match(/networks: \[default, klinikmu-production, klinikmu-edge\]/g)).toHaveLength(1); // app (edge, HYG-AUDIT-79)
    expect(app.match(/\/data\/klinikmu\/production\/kek:\/run\/secrets\/kek:ro/g)).toHaveLength(2);
  });

  // VW-1: without these lines the values the owner sets in Coolify never reach the containers. Optional: the set is all or nothing (cloud/config.ts).
  it("hands the five WHATSAPP_* values to app and worker, production and staging, empty when unset", () => {
    for (const c of [app, code(read("deploy/staging/compose.yaml"))]) {
      for (const v of ["GRAPH_VERSION", "APP_SECRET", "VERIFY_TOKEN", "OTP_PHONE_NUMBER_ID", "OTP_ACCESS_TOKEN"]) {
        expect(c.match(new RegExp(`^ +WHATSAPP_${v}: .+$`, "gm"))?.map((l) => l.trim()), v).toEqual(Array(2).fill(`WHATSAPP_${v}: \${WHATSAPP_${v}:-}`));
      }
    }
  });

  it("requires every residency statement instead of defaulting it", () => {
    const residency = app.match(/RESIDENCY_[A-Z_]+: .+/g) ?? [];
    expect(residency).toHaveLength(15);
    for (const line of residency) expect(line).toMatch(/^(RESIDENCY_[A-Z_]+): \$\{\1:\?\}$/);
  });

  it("requires APP_RELEASE_DIGEST on the production app service", () => {
    const appService = app.split("\n  app:\n")[1].split("\n  worker:\n")[0];
    expect(appService.match(/^ +APP_RELEASE_DIGEST: .+$/gm)?.map((l) => l.trim())).toEqual([
      "APP_RELEASE_DIGEST: ${APP_RELEASE_DIGEST:?}",
    ]);
  });

  it("wires and documents storage:confirm across worker build, production README and RELEASE.md", () => {
    expect(read("deploy/production/README.md")).toContain("/app/migrate/worker/db/storage-confirm.js");
    expect(JSON.parse(read("tsconfig.worker.json")).include).toContain("src/db/storage-confirm.ts");
    const steps = read("RELEASE.md").split("\n## Steps of every release\n")[1]?.split("\n## ")[0] ?? "";
    expect(steps).toContain("storage:confirm");
  });

  it("caps container logs on every service in production and staging compose files", () => {
    const line = '    logging: { driver: json-file, options: { max-size: "20m", max-file: "5" } }';
    const missing: string[] = [];
    let total = 0;
    for (const file of [
      "deploy/production/compose.yaml",
      "deploy/production/database.compose.yaml",
      "deploy/staging/compose.yaml",
    ]) {
      const src = code(read(file));
      const start = src.indexOf("services:\n");
      const rest = src.slice(start + "services:\n".length);
      const end = rest.search(/\n(?:networks|volumes):/);
      const block = end < 0 ? rest : rest.slice(0, end);
      const parts = block.split(/^ {2}(?=[a-z-]+:$)/m).filter((p) => p.trim().length > 0);
      for (const part of parts) {
        const name = part.slice(0, part.indexOf(":"));
        total++;
        if (!part.split("\n").includes(line)) missing.push(`${file}:${name}`);
      }
    }
    expect(total).toBe(8);
    expect(missing).toEqual([]);
  });

  it("documents the three owner-role src/db commands in production README and copies them in Dockerfile", () => {
    const readme = read("deploy/production/README.md");
    const dockerfile = read("Dockerfile");
    for (const file of ["src/db/vendor-bootstrap.ts", "src/db/vendor-allow-address.ts", "src/db/receipt-retry.ts"]) {
      expect(readme, file).toContain(file);
      expect(dockerfile, file).toContain(`COPY ${file} ./migrate/${file}`);
    }
  });
});
