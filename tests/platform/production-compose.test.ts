// deploy/production (HYG-AUDIT-76): the production definition keeps PostgreSQL in its own Coolify resource and carries no staging
// value. Text checks (no YAML dependency); the full stack was drilled locally (BUILD-LOG.md 2026-12-07) and the backup job runs in
// the restore drill (backup.test.ts, RUN_BACKUP_DRILL).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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

  it("requires every residency statement instead of defaulting it", () => {
    const residency = app.match(/RESIDENCY_[A-Z_]+: .+/g) ?? [];
    expect(residency).toHaveLength(15);
    for (const line of residency) expect(line).toMatch(/^(RESIDENCY_[A-Z_]+): \$\{\1:\?\}$/);
  });
});
