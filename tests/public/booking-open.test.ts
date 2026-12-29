// onlineBookingOpen() says the same as the code route would (B1): each case asks both. No network and no database: `fetch` is stubbed, and a store
// that is reached throws, which the route reports as "tidak_tersedia"; every refusal before that point has another answer.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: vi.fn(async () => (await import("./clinic-host")).hostDb(["klinik-alpha"])) }));
const { POST } = await import("../../src/app/api/v1/public/booking/otp/route");
const { hostDb } = await import("./clinic-host");
const { codeRouteOpen, onlineBookingOpen } = await import("../../src/modules/public-site/booking/open");
const { parseWhatsappConfig, setWhatsappConfigForTests } = await import("../../src/modules/messaging/cloud/config");

const HOST = "klinik-alpha.klinik.localhost:3000";
const WA = {
  WHATSAPP_GRAPH_VERSION: "v21.0", WHATSAPP_APP_SECRET: "0".repeat(32), WHATSAPP_VERIFY_TOKEN: "synthetic-verify-token",
  WHATSAPP_OTP_PHONE_NUMBER_ID: "1234567890", WHATSAPP_OTP_ACCESS_TOKEN: "synthetic-access-token-000",
};
const KEYS = { TURNSTILE_SITE_KEY: "site-key", TURNSTILE_SECRET_KEY: "dummy-secret-never-sent-anywhere" };
const PROD = { DEPLOY_ENV: "production", TRUSTED_IP_HEADER: "x-real-ip", PUBLIC_BOOKING_HMAC_SECRET: "synthetic-hmac-secret-value" };

beforeEach(() => {
  for (const k of [...Object.keys(WA), ...Object.keys(KEYS), "TURNSTILE_SITE_KEY_2", "TURNSTILE_SECRET_KEY_2", "TRUSTED_IP_HEADER"]) vi.stubEnv(k, "");
  vi.stubGlobal("fetch", async () => Response.json({ success: true, hostname: HOST.split(":")[0] }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  setWhatsappConfigForTests(undefined);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A complete form as the page would send it: a token only when the page could show the widget. */
async function route(): Promise<string> {
  const body = new FormData();
  for (const [k, v] of Object.entries({
    layanan: "facial-oksigen", cabang: "kemang", mulai: "2026-12-10T03:00:00.000Z", nama: "Pasien Sintetis", hp: "081234567890",
    lahir_hari: "1", lahir_bulan: "1", lahir_tahun: "1990", jenis_kelamin: "female", ...(process.env.TURNSTILE_SITE_KEY ? { "cf-turnstile-response": "tok" } : {}),
  })) body.set(k, v);
  const res = await POST(new NextRequest(`http://${HOST}/api/v1/public/booking/otp`, { method: "POST", headers: { host: HOST, origin: `http://${HOST}`, "x-real-ip": "203.0.113.7" }, body }));
  return new URL(res.headers.get("location") ?? "", "http://x").searchParams.get("galat") ?? String(res.status);
}

it.each<[string, Record<string, string>, string]>([
  ["production without WhatsApp", { ...PROD, ...KEYS }, "kirim_gagal"],
  ["production with WhatsApp and Turnstile", { ...PROD, ...KEYS, ...WA }, "tidak_tersedia"],
  ["production without Turnstile", { ...PROD, ...WA }, "verifikasi"],
  ["production with a Turnstile secret but no site key", { ...PROD, ...WA, TURNSTILE_SECRET_KEY: KEYS.TURNSTILE_SECRET_KEY }, "verifikasi"],
  ["production without the trusted address header", { ...PROD, ...KEYS, ...WA, TRUSTED_IP_HEADER: "" }, "403"],
  ["the mock sender outside production", { DEPLOY_ENV: "local" }, "tidak_tersedia"],
  ["outside production with a Turnstile secret but no site key", { DEPLOY_ENV: "local", TURNSTILE_SECRET_KEY: KEYS.TURNSTILE_SECRET_KEY }, "verifikasi"],
])("%s: page and route agree", async (_name, env, answer) => {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  setWhatsappConfigForTests(parseWhatsappConfig(process.env));
  expect(await route()).toBe(answer);
  const reachesTheStore = answer === "tidak_tersedia";
  expect(codeRouteOpen(1)).toBe(reachesTheStore);
  expect(await onlineBookingOpen("klinik-alpha", hostDb(["klinik-alpha"]) as never)).toBe(reachesTheStore);
});

it("a half-filled WhatsApp configuration is closed, never an error on the page", () => {
  expect(codeRouteOpen(1, { ...PROD, ...KEYS, WHATSAPP_GRAPH_VERSION: "v21.0" })).toBe(false);
});

it("counts the keys of the widget the address uses", () => {
  const env = { ...PROD, ...KEYS, ...WA };
  expect(codeRouteOpen(2, env)).toBe(false);
  expect(codeRouteOpen(2, { ...env, TURNSTILE_SITE_KEY_2: "site-key-2", TURNSTILE_SECRET_KEY_2: "dummy-secret-2" })).toBe(true);
});
