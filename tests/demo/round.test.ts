// One whole demo seed at another moment (DEMO_ROUND_AT, ISO time in the past): which patient comes on which day follows the weekday, what is left of today follows the hour.
// Not part of the suite: about three minutes each. All seven weekdays at four hours: node tests/demo/round.mjs
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { seedStagingDemo } from "../../scripts/demo/seed";
import { createHarness } from "../rls/harness";
import { checkBooks, checkClinical, checkLife } from "./checks";

const at = process.env.DEMO_ROUND_AT;
it.skipIf(!at)(`seeds a whole demo at ${at}`, async () => {
  const testNow = new Date(at!);
  const behind = Date.now() - testNow.getTime();
  process.env.DEPLOY_ENV = "staging"; // this file has its own process
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 9)]]) });
  const dir = mkdtempSync(join(tmpdir(), "demo-round-"));
  const h = await createHarness({ platformEnv: "staging" });
  try {
    const [app, auth, vendor] = [await h.createLoginRole("", [APP_GROUP_ROLE]), await h.createLoginRole("", [AUTH_GROUP_ROLE]), await h.createLoginRole("", [VENDOR_GROUP_ROLE])];
    const summary = await seedStagingDemo({
      ownerDatabaseUrl: h.ownerUrl(), appDatabaseUrl: h.urlAs(app), authDatabaseUrl: h.urlAs(auth), vendorDatabaseUrl: h.urlAs(vendor), credentialsOutputPath: join(dir, "credentials.json"),
      appUrl: "http://127.0.0.1:3000", vendorUrl: "https://vendor.staging.test", authSecret: randomBytes(32).toString("base64"), vendorAllowlistCidr: "203.0.113.0/24", env: { DEPLOY_ENV: "staging" }, testNow,
    });
    const seeded = { admin: h.admin, appPool: await openAppPool({ connectionString: h.urlAs(app), max: 4 }, APP_GROUP_ROLE), summary, started: testNow, now: new Date(Date.now() - behind) };
    const failed: string[] = [];
    try {
      for (const [name, check] of Object.entries({ life: checkLife, clinical: checkClinical, books: checkBooks })) await check(seeded).catch((e: Error & { actual?: unknown }) => failed.push(`${name}: ${e.message} ${/checks\.ts:\d+/.exec(e.stack ?? "")?.[0]} got ${JSON.stringify(e.actual)?.slice(0, 200)}`));
    } finally {
      await seeded.appPool.end();
    }
    if (process.env.DEMO_ROUND_OUT) appendFileSync(process.env.DEMO_ROUND_OUT, `${JSON.stringify({ at, counts: summary.counts, journals: summary.outboxDrained.journalEntries, missing: summary.outboxDrained.missingReceipt, failed })}\n`);
    expect(failed).toEqual([]);
  } finally {
    await h.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 900_000);
