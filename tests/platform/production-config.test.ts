// The values a production server refuses to start with (src/lib/production-config.ts). The start itself, over HTTP: hosts.spec.ts "the start in production mode".
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkProductionConfig, PRODUCTION_SECRETS, productionConfigErrors } from "../../src/lib/production-config";
import { publicBookingHmacKey } from "../../src/modules/public-site/booking/db";

const read = (p: string) => readFileSync(join(import.meta.dirname, "../..", p), "utf8");
const good = (): Record<string, string> => ({
  DEPLOY_ENV: "production", APP_URL: "https://app.test", VENDOR_URL: "https://vendor.test", APP_DATABASE_URL: "postgres://app@db:5432/c", AUTH_DATABASE_URL: "postgres://auth@db:5432/c", VENDOR_DATABASE_URL: "postgres://vendor@db:5432/c",
  KEK_FILE: "/run/secrets/kek", TRUSTED_IP_HEADER: "cf-connecting-ip", ...Object.fromEntries(PRODUCTION_SECRETS.map((k) => [k, randomBytes(48).toString("base64")])),
});

describe("production configuration", () => {
  it("passes with complete values, and asks nothing of a local, demo or staging server", () => {
    expect(productionConfigErrors(good())).toEqual([]);
    for (const DEPLOY_ENV of [undefined, "local", "demo", "staging"]) expect(productionConfigErrors({ DEPLOY_ENV, ALLOW_INSECURE_APP_URL: "1" })).toEqual([]);
  });

  it.each(["APP_DATABASE_URL", "AUTH_DATABASE_URL", "VENDOR_DATABASE_URL", "KEK_FILE", "TRUSTED_IP_HEADER", "APP_URL", "VENDOR_URL", ...PRODUCTION_SECRETS])("refuses a missing or empty %s", (k) => {
    for (const v of [undefined, "", "  "]) expect(productionConfigErrors({ ...good(), [k]: v })).toEqual([expect.stringContaining(k)]);
  });

  it("refuses a short, demo, guessable or shared secret and never repeats it", () => {
    const local = publicBookingHmacKey({ DEPLOY_ENV: "local" }); // the fallback of local runs, as it stands in the source
    const aftercare = /return "([^"]+)";/.exec(read("src/modules/crm/aftercare/aftercare.ts"))![1];
    for (const v of ["x".repeat(31), local, aftercare, "a".repeat(64), "please-change-me-please-change-me-0123", "01234567890123456789012345678901", "replace-with-a-real-secret-9f3kq7zv"]) {
      const errors = productionConfigErrors({ ...good(), PUBLIC_BOOKING_HMAC_SECRET: v });
      expect(errors, v).toEqual([expect.stringContaining("PUBLIC_BOOKING_HMAC_SECRET")]);
      expect(errors[0]).not.toContain(v);
    }
    const e = good();
    expect(productionConfigErrors({ ...e, PUBLIC_BOOKING_HMAC_SECRET: e.BETTER_AUTH_SECRET })).toEqual(["PUBLIC_BOOKING_HMAC_SECRET is the same as BETTER_AUTH_SECRET"]);
    expect(productionConfigErrors({ ...e, SITE_PROBE_SECRET: e.BETTER_AUTH_SECRET })).toEqual(["SITE_PROBE_SECRET is the same as BETTER_AUTH_SECRET"]);
    expect(productionConfigErrors({ ...e, SITE_PROBE_SECRET: randomBytes(48).toString("base64") })).toEqual([]);
  });

  it("refuses one login or one address for two parts, and an address that is none", () => {
    const e = good();
    for (const v of [e.APP_DATABASE_URL, "postgresql://app@db/c?sslmode=require"]) expect(productionConfigErrors({ ...e, VENDOR_DATABASE_URL: v }), v).toEqual(["VENDOR_DATABASE_URL has the same login as APP_DATABASE_URL"]);
    for (const v of ["demo-db", "postgres://db/c", "https://app@db/c"]) expect(productionConfigErrors({ ...e, APP_DATABASE_URL: v }), v).toEqual(["APP_DATABASE_URL must be a postgres address with its login"]);
    expect(productionConfigErrors({ ...e, VENDOR_URL: `${e.APP_URL}/vendor` })).toEqual(["VENDOR_URL is the same as APP_URL"]);
    for (const v of ["https://", "https://bad host", "app.test", "https://localhost:3000", "https://app.localhost", "https://127.0.0.1", "https://[::1]"]) expect(productionConfigErrors({ ...e, APP_URL: v }), v).toEqual(["APP_URL must be a public https address"]);
  });

  it("refuses the switch for insecure addresses, http, and the test keys of Turnstile", () => {
    for (const [k, v] of [["ALLOW_INSECURE_APP_URL", "1"], ["APP_URL", "http://localhost:3000"], ["VENDOR_URL", "http://vendor.test"], ["TURNSTILE_SECRET_KEY", "1x0000000000000000000000000000000AA"], ["TURNSTILE_SITE_KEY", "1x00000000000000000000AA"], ["TURNSTILE_SITE_KEY_2", "2x00000000000000000000AB"], ["TURNSTILE_SECRET_KEY_2", "3x0000000000000000000000000000000AA"]] as const) {
      expect(() => checkProductionConfig({ ...good(), [k]: v }), k).toThrow(k);
    }
  });

  it("the production compose file hands every one of these values to the app", () => {
    const app = read("deploy/production/compose.yaml").split("\n  app:")[1].split("\n  worker:")[0];
    for (const k of Object.keys(good())) expect(app, k).toMatch(new RegExp(`^ +${k}: \\S`, "m"));
    expect(app).not.toContain("ALLOW_INSECURE_APP_URL");
  });
});
