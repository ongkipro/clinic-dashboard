// The sign-in steps as pages (P21): a step opened without what it works on goes to the sign-in screen, a locked session and a
// sign-in waiting for its code do not (no redirect loop), on both surfaces; and the security panel shows no password field until
// a form is asked for, with no inline style (the vendor console's CSP refuses them).
import { randomBytes } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "../../src/auth/server";
import { type AuthEnv, Client, createAuthEnv, PASSPHRASE, secretFromUri, totp } from "./helpers";

const req = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => req.headers,
  cookies: async () => ({
    getAll: () => (req.headers.get("cookie") ?? "").split("; ").filter(Boolean).map((p) => ({ name: p.slice(0, p.indexOf("=")), value: p.slice(p.indexOf("=") + 1) })),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));

const { needsChallenge, needsSession } = await import("../../src/app/(auth)/step-guard");
const { SecurityPanel } = await import("../../src/app/(auth)/security-panel");
const goes = (p: Promise<void>) => p.then(() => "stays", (e: { to?: string }) => e.to ?? Promise.reject(e));

let env: AuthEnv;
beforeAll(async () => {
  env = await createAuthEnv();
});
afterAll(() => env?.close());
beforeEach(() => {
  req.headers = new Headers();
});

describe("a sign-in step without what it works on goes to the sign-in screen", () => {
  it("enrolment and lock screen: no session goes; signed in, owing a second factor, and locked stay", async () => {
    const auth = async () => env.auth;
    expect(await goes(needsSession(auth, "/masuk"))).toBe("/masuk");

    const email = "langkah@klinik-sintetis.test";
    const u = await env.auth.createStaffAccount({ email, name: "Staf Langkah", password: PASSPHRASE });
    env.roles.set(u.id, ["fo_cashier"]);
    const c = new Client(env.auth);
    expect((await c.signIn(email)).status).toBe(200);
    req.headers = c.headers();
    expect(await goes(needsSession(auth, "/masuk"))).toBe("stays");
    env.roles.set(u.id, ["finance"]);
    expect((await env.auth.checkSession(c.headers(), { activity: false })).gate).toBe("enrol_totp");
    expect(await goes(needsSession(auth, "/masuk"))).toBe("stays");
    env.roles.set(u.id, ["fo_cashier"]);
    await env.h.admin.query("update auth_session set locked_at = now() where user_id = $1", [u.id]);
    expect((await env.auth.checkSession(c.headers(), { activity: false })).gate).toBe("locked");
    expect(await goes(needsSession(auth, "/masuk"))).toBe("stays");
  });

  it("an auth service that cannot answer keeps the screen", async () => {
    expect(await goes(needsSession(async () => Promise.reject(new Error("no database")), "/masuk"))).toBe("stays");
  });

  it("Verifikasi: only a sign-in waiting for its code stays (the real challenge cookie)", async () => {
    expect(await goes(needsChallenge("/masuk"))).toBe("/masuk");
    const email = "kode@klinik-sintetis.test";
    await env.auth.createStaffAccount({ email, name: "Staf Kode", password: PASSPHRASE });
    const c = new Client(env.auth);
    await c.signIn(email);
    const uri = String((await c.post("/two-factor/enable", { password: PASSPHRASE })).json.totpURI);
    expect((await c.post("/two-factor/verify-totp", { code: totp(secretFromUri(uri)) })).status).toBe(200);
    // A finished sign-in owes no code.
    req.headers = c.headers();
    expect(await goes(needsChallenge("/masuk"))).toBe("/masuk");
    const d = new Client(env.auth);
    expect((await d.signIn(email)).json.twoFactorRedirect).toBe(true);
    req.headers = d.headers();
    expect(await goes(needsChallenge("/masuk"))).toBe("stays");
  });

  it("Verifikasi on the vendor host reads the vendor surface's own challenge cookie", async () => {
    const vendor = createAuth({
      pool: env.pool, secret: randomBytes(32).toString("base64"), baseURL: "https://vendor.test", surface: "vendor", roles: async () => [], allowAddress: async () => true,
    });
    const name = (await vendor.auth.$context).createAuthCookie("two_factor").name;
    req.headers = new Headers({ cookie: `${name}=x` });
    expect(await goes(needsChallenge("/vendor/masuk"))).toBe("stays");
    req.headers = new Headers({ cookie: `${name}=` });
    expect(await goes(needsChallenge("/vendor/masuk"))).toBe("/vendor/masuk");
  });
});

describe("security panel", () => {
  const panel = (totpRequired: boolean, totpEnabled = true) =>
    renderToStaticMarkup(
      createElement(SecurityPanel, {
        here: "/saya/keamanan", enrolPath: "/aktifkan-2fa", email: "a@klinik-sintetis.test", totpEnabled, totpRequired,
        sessions: [
          { id: "s2", device: "Safari di iPhone", ip: null, since: "2 Des 2026, 01.58 WIB", current: false },
          { id: "s1", device: "Chrome di Linux", ip: null, since: "1 Des 2026, 01.58 WIB", current: true },
        ],
        endSession: async () => true,
      }),
    );

  it("starts with three buttons, no form and no field; the sessions follow the two-step status", () => {
    const html = panel(true);
    expect(html).not.toMatch(/<form|<input/);
    expect(html).not.toMatch(/\sstyle=/);
    expect([...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((x) => x[1])).toEqual(["Ubah Kata Sandi", "Buat Kode Cadangan Baru", "Ganti Autentikator", "Keluarkan"]);
    expect(html.indexOf('id="sesi"')).toBeGreaterThan(html.indexOf('id="dua-langkah"'));
  });

  it("without an authenticator the enrolment waits behind its button too", () => {
    const html = panel(false, false);
    expect(html).not.toMatch(/<form|<input/);
    expect(html).toContain("Pasang Autentikator");
  });

  it("lists this device first and offers to end only the others", () => {
    const html = panel(true);
    expect(html.indexOf("Chrome di Linux")).toBeLessThan(html.indexOf("Safari di iPhone"));
    expect(html.match(/>Keluarkan</g)).toHaveLength(1);
  });

  it("many other sessions: one action for all of them, the first four in view, the rest behind a button", () => {
    const html = renderToStaticMarkup(
      createElement(SecurityPanel, {
        here: "/saya/keamanan", enrolPath: "/aktifkan-2fa", email: "a@klinik-sintetis.test", totpEnabled: true, totpRequired: true,
        sessions: Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, device: "Chrome di Linux", ip: null, since: `${i} Des 2026, 01.58 WIB`, current: i === 0 })),
        endSession: async () => true,
      }),
    );
    expect(html.match(/>Keluarkan Semua</g)).toHaveLength(1);
    expect(html.match(/>Keluarkan</g)).toHaveLength(6);
    expect(html).toContain("6 sesi masih masuk");
    expect(html).toContain("Tampilkan 2 sesi lainnya");
    expect(html).not.toMatch(/<form|<input|\sstyle=/);
  });

  it("only an account that may do without the authenticator can turn it off", () => {
    expect(panel(true)).not.toContain("Matikan");
    expect(panel(false)).toContain("Matikan Autentikator");
  });
});
