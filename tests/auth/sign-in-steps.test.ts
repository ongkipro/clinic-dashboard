// The sign-in steps as pages (P21): a step opened without what it works on goes to the sign-in screen, a locked session and a
// sign-in waiting for its code do not (no redirect loop), on both surfaces; and the security panel shows no password field until
// a form is asked for, with no inline style (the vendor console's CSP refuses them).
import { randomBytes } from "node:crypto";
import { createElement } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Auth, createAuth } from "../../src/auth/server";
import { type AuthEnv, Client, createAuthEnv, PASSPHRASE, secretFromUri, totp } from "./helpers";

const req = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => req.headers,
  cookies: async () => ({
    get: () => undefined,
    getAll: () => (req.headers.get("cookie") ?? "").split("; ").filter(Boolean).map((p) => ({ name: p.slice(0, p.indexOf("=")), value: p.slice(p.indexOf("=") + 1) })),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  useRouter: () => ({ refresh: () => undefined }),
}));

const serve = vi.hoisted(() => ({ auth: undefined as unknown as () => Promise<Auth> }));
vi.mock("../../src/auth/instance", () => ({ getAuth: () => serve.auth() }));
vi.mock("../../src/app/(auth)/masuk/after", () => ({ afterSignIn: async () => ({ to: "/" }) }));

const { hasAuthenticator, needsChallenge, needsNoAuthenticator, needsSession, whileLocked } = await import("../../src/app/(auth)/step-guard");
const { SecurityPanel } = await import("../../src/app/(auth)/security-panel");
const goes = (p: Promise<unknown>) => p.then(() => "stays", (e: { to?: string }) => e.to ?? Promise.reject(e));

let env: AuthEnv;
beforeAll(async () => {
  env = await createAuthEnv();
});
afterAll(() => env?.close());
beforeEach(() => {
  req.headers = new Headers();
});

it("a step left halfway goes on from where the account is: after enrolment, and after the old authenticator was turned off", async () => {
  const { default: enrolPage } = await import("../../src/app/(auth)/aktifkan-2fa/page");
  const { default: newPhonePage } = await import("../../src/app/(auth)/masuk/autentikator-baru/page");
  const { AlreadyOn } = await import("../../src/app/(auth)/aktifkan-2fa/already-on");
  const { Renew } = await import("../../src/app/(auth)/renew");
  serve.auth = async () => env.auth;
  const shown = async (page: () => Promise<React.ReactElement<{ children: React.ReactElement<{ cut?: boolean }> }>>) => (await page()).props.children;
  const email = `setengah.${Date.now()}@klinik-sintetis.test`;
  const u = await env.auth.createStaffAccount({ email, name: "Dokter Langkah", password: PASSPHRASE });
  env.roles.set(u.id, ["doctor"]);
  const c = new Client(env.auth);
  await c.signIn(email);
  req.headers = c.headers();
  expect((await shown(enrolPage)).type).not.toBe(AlreadyOn);
  const on = (await c.post("/two-factor/enable", { password: PASSPHRASE })).json;
  expect(await hasAuthenticator(serve.auth, true)).toBe(false); // a key that was never confirmed is none
  expect((await c.post("/two-factor/verify-totp", { code: totp(secretFromUri(String(on.totpURI))) })).status).toBe(200);
  req.headers = c.headers();
  expect((await shown(enrolPage)).type).toBe(AlreadyOn); // reloaded before the codes were saved
  expect(await shown(newPhonePage)).toMatchObject({ type: Renew, props: { cut: false } });
  const code = (on.backupCodes as string[])[0];
  expect((await c.post("/two-factor/disable", { password: PASSPHRASE, code })).status).toBe(200);
  req.headers = c.headers();
  expect(await shown(newPhonePage)).toMatchObject({ type: Renew, props: { cut: true } }); // asks no recovery code any more
  expect((await c.post("/two-factor/enable", { password: PASSPHRASE })).status).toBe(200);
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
    expect(await goes(needsSession(auth, "/masuk", "/terkunci"))).toBe("/terkunci"); // the pages of a new authenticator
  });

  it("lock screen, bookmark of /masuk and renewal say only what is true (AU-people-settings-19)", async () => {
    const auth = async () => env.auth;
    const { StillIn } = await import("../../src/app/(auth)/masuk/still-in");
    const line = async (ke?: string) => renderToStaticMarkup(createElement("div", null, await StillIn({ auth, searchParams: Promise.resolve({ ke }) })));
    expect(await goes(whileLocked(auth, "/pasien?q=a"))).toBe("/masuk?ke=%2Fpasien%3Fq%3Da");
    expect(await line()).toBe("<div></div>");
    const email = "kunci@klinik-sintetis.test";
    const u = await env.auth.createStaffAccount({ email, name: "Staf Kunci", password: PASSPHRASE });
    env.roles.set(u.id, ["fo_cashier"]);
    const c = new Client(env.auth);
    await c.signIn(email);
    req.headers = c.headers();
    expect(await goes(whileLocked(auth, "/"))).toBe("/"); // nothing is locked, or another tab lifted it
    expect(await goes(whileLocked(auth, "/pasien"))).toBe("/pasien");
    expect(await line()).toMatch(new RegExp(`Anda masih masuk sebagai <strong>${email}</strong>.*href="/"`));
    expect(await line("/kasir")).toContain('href="/kasir"');
    expect(await line("//evil.test")).toContain('href="/"');
    expect(await needsNoAuthenticator(auth)).toBe(true); // the front desk has none: no "old one that is no longer valid"
    env.roles.set(u.id, ["doctor"]);
    expect(await needsNoAuthenticator(auth)).toBe(false);
    expect(await line()).toBe("<div></div>"); // a step is still owed
    env.roles.set(u.id, ["fo_cashier"]);
    await env.h.admin.query("update auth_session set locked_at = now() where user_id = $1", [u.id]);
    expect(await goes(whileLocked(auth, "/"))).toBe("stays");
    expect(await line()).toContain(email); // the way on leads over the lock screen
  });

  it("the lock screen arrives whole: whose lock it is, the account line and the password button in one piece, however slow the reads", async () => {
    const { default: lockPage } = await import("../../src/app/(auth)/terkunci/page");
    const email = "utuh@klinik-sintetis.test";
    const u = await env.auth.createStaffAccount({ email, name: "Staf Utuh", password: PASSPHRASE });
    env.roles.set(u.id, ["fo_cashier"]);
    const c = new Client(env.auth);
    await c.signIn(email);
    await env.h.admin.query("update auth_session set locked_at = now() where user_id = $1", [u.id]);
    req.headers = c.headers();
    const late = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A) => {
      await new Promise((r) => setTimeout(r, 100));
      return f(...a);
    };
    serve.auth = async () => ({ ...env.auth, checkSession: late(env.auth.checkSession), ownSecurity: late(env.auth.ownSecurity) }) as Auth;
    // read as it is sent, not after all is there: a part that comes later leaves a <template> in its place
    const html = await new Response(await renderToReadableStream(await lockPage({ searchParams: Promise.resolve({}) }))).text();
    expect(html).toContain("Buka Kunci");
    expect(html).toContain(`<input type="hidden" name="akun" value="${u.id}"/>`); // without it the password is refused as "belum siap"
    expect(html).toContain(`<strong>${email}</strong>`); // drawn later it moves the button down
    expect(html).not.toContain("<template");
  });

  it("an auth service that cannot answer keeps the screen", async () => {
    expect(await goes(whileLocked(async () => Promise.reject(new Error("no database")), "/"))).toBe("stays");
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
