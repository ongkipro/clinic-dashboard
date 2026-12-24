// HYG-AUDIT-69: one-time link tokens (staff / first-Owner invitation, Tim Vendor invitation, IAM-15 recovery) travel in the URL
// fragment, never the path or query. Covers: every link generator emits the fragment form; the browser side clears the fragment at
// once and keeps the token out of the rendered page; the server actions and the vendor lookup accept the posted token and keep the
// one neutral answer for anything unusable; old path-form links still resolve through a fixed page that carries no token; the
// G-30 sign-in return flag; the tab's copy of the token is dropped on submit and on a terminal answer and expires after
// LINK_KEEP_SECONDS; no console line (the app's only logger) carries a token. The database side of each lookup and accept is tests/org/access.test.ts,
// tests/auth/recovery.test.ts and tests/vendor/team.test.ts.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "Tk_live-link-token-0123456789abcdefghijKLMN"; // 43 characters, base64url (synthetic)
const OTHER = "Zz_other-link-token-0123456789abcdefghijKLM"; // 43 characters

const m = vi.hoisted(() => ({
  session: { gate: "anonymous" as string },
  ownEmail: "",
  lookupInvite: vi.fn(),
  lookupOwnerInvite: vi.fn(),
  acceptWithNewAccount: vi.fn(),
  acceptOwnerWithNewAccount: vi.fn(),
  acceptInvite: vi.fn(),
  acceptOwnerInvite: vi.fn(),
  lookupRecovery: vi.fn(),
  recoverWithLink: vi.fn(),
  lookupMemberInvite: vi.fn(),
  cookie: undefined as string | undefined,
  formActions: [] as ((prev: unknown, form: FormData) => Promise<unknown>)[],
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (k: string) => (k === "clinic_undangan" && m.cookie ? { name: k, value: m.cookie } : undefined), set: () => {} }),
}));
// The forms' action functions, captured so the submit wrapper (token joins the form; the tab's copy is dropped) can be driven
// without a DOM library; the rendered form is the stub's initial state.
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  return {
    ...r,
    useActionState: (fn: (prev: unknown, form: FormData) => Promise<unknown>, init: unknown) => {
      m.formActions.push(fn);
      return [init, () => undefined, false];
    },
  };
});
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("../../src/auth/instance", () => ({
  getAuth: async () => ({ checkSession: async () => m.session, ownSecurity: async () => ({ email: m.ownEmail }) }),
}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => ({}) }));
vi.mock("../../src/modules/org/staff/staff", () => ({
  lookupInvite: m.lookupInvite,
  lookupOwnerInvite: m.lookupOwnerInvite,
  acceptWithNewAccount: m.acceptWithNewAccount,
  acceptOwnerWithNewAccount: m.acceptOwnerWithNewAccount,
  acceptInvite: m.acceptInvite,
  acceptOwnerInvite: m.acceptOwnerInvite,
}));
vi.mock("../../src/auth/recovery", async (orig) => ({
  ...(await orig<typeof import("../../src/auth/recovery")>()),
  lookupRecovery: m.lookupRecovery,
  recoverWithLink: m.recoverWithLink,
}));
vi.mock("../../src/app/vendor/_lib/server", () => ({
  vendorOrigin: () => "https://vendor.test",
  vendorPool: async () => ({}),
  vendorAuth: async () => ({ checkSession: async () => ({ gate: "anonymous" }) }),
  ipHeader: () => "x-real-ip",
}));
vi.mock("../../src/modules/vendor/team/team", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/vendor/team/team")>()),
  lookupMemberInvite: m.lookupMemberInvite,
}));

// Every console method the app could log through, captured for the whole file.
const logged: unknown[][] = [];
const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((k) =>
  vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void logged.push(a)),
);
afterAll(() => {
  for (const s of spies) s.mockRestore();
});

const { CommandError } = await import("../../src/lib/command");
const invitation = await import("../../src/app/(auth)/undangan/actions");
const recovery = await import("../../src/app/(auth)/masuk/pulihkan/actions");
const { POST } = await import("../../src/app/vendor/api/console/[action]/route");
const { recoveryPath } = await import("../../src/auth/recovery");
const { LINK_TOKEN, LINK_KEEP_SECONDS } = await import("../../src/auth/link-token");
const { returnsToInvitation } = await import("../../src/app/(auth)/masuk/dipulihkan/invite-return");
const client = await import("../../src/auth/link-token-client");

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const redirected = (p: Promise<unknown>) => p.then(() => null, (e: { to?: string }) => e.to ?? Promise.reject(e));
const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const lookup = (token: unknown, headers: Record<string, string> = { origin: "https://vendor.test", "content-type": "application/json" }) =>
  POST(
    new Request("https://vendor.test/vendor/api/console/staff-invite-lookup", { method: "POST", headers, body: JSON.stringify({ token }) }),
    { params: Promise.resolve({ action: "staff-invite-lookup" }) },
  );

beforeEach(() => {
  for (const f of Object.values(m)) if (typeof f === "function") (f as ReturnType<typeof vi.fn>).mockReset();
  m.session = { gate: "anonymous" };
  m.ownEmail = "";
  m.cookie = undefined;
});

describe("link generators emit the fragment form", () => {
  it("recovery: /masuk/pulihkan#<token>", () => {
    expect(recoveryPath(TOKEN)).toBe(`/masuk/pulihkan#${TOKEN}`);
  });

  it("staff invitation (Staf › Undang), first-Owner invitation and Tim Vendor invitation", () => {
    const staff = src("src/modules/org/staff/actions.ts");
    const consoleRoute = src("src/app/vendor/api/console/[action]/route.ts");
    expect(staff).toContain("link: `${origin}/undangan#${");
    expect(consoleRoute).toContain('link: `${process.env.APP_URL ?? ""}/undangan#${r.data.token}`');
    expect(consoleRoute).toContain("link: `${vendorOrigin()}/vendor/undangan#${r.data.token}`");
    for (const s of [staff, consoleRoute, src("src/app/(app)/staf/pulihkan-actions.ts")]) {
      expect(s).not.toMatch(/undangan\/\$\{|pulihkan\/\$\{|undangan=\$\{/);
    }
  });

  it("no sign-in step carries the invitation token in a query any more (G-30 returns by flag)", () => {
    expect(src("src/app/(auth)/masuk/page.tsx")).not.toMatch(/undangan=\$\{|\/undangan\/\$\{/);
    expect(src("src/app/(auth)/verifikasi/page.tsx")).not.toMatch(/undangan/);
    expect(src("src/app/(auth)/undangan/invitation.tsx")).not.toMatch(/\?undangan=|\/undangan\/\$\{/);
  });
});

describe("the browser side: fragment read once, cleared at once, never rendered", () => {
  const storage = new Map<string, string>();
  const replace = vi.fn();
  function at(href: string) {
    const u = new URL(href, "https://app.test");
    vi.stubGlobal("location", { hash: u.hash, pathname: u.pathname });
    vi.stubGlobal("history", { replaceState: replace });
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    });
  }
  beforeEach(() => {
    storage.clear();
    replace.mockReset();
  });
  afterAll(() => vi.unstubAllGlobals());

  const kept = (base: string) => {
    const raw = storage.get(`link-token:${base}`);
    return raw ? (JSON.parse(raw) as { token: string; until: number }) : undefined;
  };

  it("reads #<token>, removes it from the address bar and keeps it for a reload of this tab, at most LINK_KEEP_SECONDS", () => {
    at(`/undangan#${TOKEN}`);
    const before = Date.now();
    expect(client.readLinkToken("/undangan")).toBe(TOKEN);
    expect(replace).toHaveBeenCalledWith(null, "", "/undangan");
    expect(kept("/undangan")?.token).toBe(TOKEN);
    expect(kept("/undangan")!.until - before).toBeLessThanOrEqual(LINK_KEEP_SECONDS * 1000 + 50);
    at("/undangan");
    expect(client.readLinkToken("/undangan")).toBe(TOKEN);
    expect(replace).toHaveBeenCalledTimes(1);
    // An abandoned link: after LINK_KEEP_SECONDS the tab's copy is gone on the next read.
    storage.set("link-token:/undangan", JSON.stringify({ token: TOKEN, until: Date.now() - 1 }));
    expect(client.readLinkToken("/undangan")).toBeNull();
    expect(storage.has("link-token:/undangan")).toBe(false);
    // A bare string (anything not written by keepLinkToken) is no token either.
    storage.set("link-token:/undangan", TOKEN);
    expect(client.readLinkToken("/undangan")).toBeNull();
  });

  it("a malformed fragment is no token and drops a kept one; forgetLinkToken drops it too", () => {
    at(`/masuk/pulihkan#${TOKEN}`);
    client.readLinkToken("/masuk/pulihkan");
    at("/masuk/pulihkan#bukan token!");
    expect(client.readLinkToken("/masuk/pulihkan")).toBeNull();
    at("/masuk/pulihkan");
    expect(client.readLinkToken("/masuk/pulihkan")).toBeNull();
    at(`/masuk/pulihkan#${TOKEN}`);
    client.readLinkToken("/masuk/pulihkan");
    client.forgetLinkToken("/masuk/pulihkan");
    at("/masuk/pulihkan");
    expect(client.readLinkToken("/masuk/pulihkan")).toBeNull();
    expect([TOKEN.length, OTHER.length, LINK_TOKEN.test(TOKEN), LINK_TOKEN.test(OTHER)]).toEqual([43, 43, true, true]);
  });

  it("a submit drops the tab's copy; it comes back only for an answer that leaves the link usable", async () => {
    const { AcceptForm } = await import("../../src/app/(auth)/undangan/accept-form");
    const { RecoverForm } = await import("../../src/app/(auth)/masuk/pulihkan/recover-form");
    const pw = "perahu layar menepi 2027";
    m.lookupOwnerInvite.mockResolvedValue(null);
    for (const [Form, base, gone, run] of [
      [AcceptForm, "/undangan", "Undangan sudah tidak berlaku. Sudah pernah menerimanya? Langsung masuk saja. Jika belum, minta undangan baru.", (ok: boolean | null) => m.acceptWithNewAccount.mockResolvedValueOnce(ok)],
      [RecoverForm, "/masuk/pulihkan", "Tautan pemulihan tidak berlaku. Minta tautan baru ke Owner klinik Anda.", (ok: boolean | null) => m.recoverWithLink.mockResolvedValueOnce(ok ? "ok" : "gone")],
    ] as const) {
      m.formActions.length = 0;
      renderToStaticMarkup(createElement(Form as (p: { token: string; email: string }) => React.ReactElement, { token: TOKEN, email: "dewi@klinik-sintetis.test" }));
      const submit = m.formActions[0];
      at(`${base}#${TOKEN}`);
      client.readLinkToken(base);
      // Mismatch: the link is still usable, so the tab keeps it.
      expect(await submit({}, form({ password: pw, confirm: `${pw}!` }))).toEqual({ error: "Kedua kata sandi tidak sama." });
      expect(kept(base)?.token).toBe(TOKEN);
      // Used / expired / cancelled: the one neutral answer, and the tab's copy is gone.
      run(null);
      expect(await submit({}, form({ password: pw, confirm: pw }))).toEqual({ error: gone });
      expect(kept(base)).toBeUndefined();
      // Success (redirect): gone too, and the posted form carried the token.
      client.keepLinkToken(base, TOKEN);
      run(true);
      expect(await redirected(submit({}, form({ password: pw, confirm: pw })))).toMatch(/^\/masuk\?/);
      expect(kept(base)).toBeUndefined();
    }
    expect(m.acceptWithNewAccount).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), TOKEN, pw);
    expect(m.recoverWithLink).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), TOKEN, pw);
  });

  it("the forms post the token without rendering it (no hidden input, no attribute)", async () => {
    const { AcceptForm } = await import("../../src/app/(auth)/undangan/accept-form");
    const { AcceptSignedInForm } = await import("../../src/app/(auth)/undangan/accept-signed-in");
    const { RecoverForm } = await import("../../src/app/(auth)/masuk/pulihkan/recover-form");
    const { MemberAcceptForm } = await import("../../src/app/vendor/undangan/accept-form");
    const html = [
      renderToStaticMarkup(createElement(AcceptForm, { token: TOKEN, email: "dewi@klinik-sintetis.test" })),
      renderToStaticMarkup(createElement(AcceptSignedInForm, { token: TOKEN })),
      renderToStaticMarkup(createElement(RecoverForm, { token: TOKEN, email: "dewi@klinik-sintetis.test" })),
      renderToStaticMarkup(createElement(MemberAcceptForm, { token: TOKEN, email: "sari@vendor-sintetis.test" })),
    ];
    for (const h of html) {
      expect(h).toContain("<form");
      expect(h).not.toContain(TOKEN);
    }
  });

  it("the link pages and the old path-form routes render no token (the old routes never read it)", async () => {
    const pages = await Promise.all([
      import("../../src/app/(auth)/undangan/page"),
      import("../../src/app/(auth)/masuk/pulihkan/page"),
      import("../../src/app/vendor/undangan/page"),
    ]);
    for (const p of pages) {
      const h = renderToStaticMarkup(createElement(p.default as () => React.ReactElement));
      expect(h).toContain('aria-busy="true"');
      expect(h).not.toContain(TOKEN);
      expect(p.metadata).toMatchObject({ referrer: "no-referrer", robots: { index: false, follow: false } });
    }
  });

  it("old path-form links (clinic invitation, recovery, Tim Vendor): a fixed page with no token; its script moves it to the fragment", async () => {
    const routes = [
      ["/undangan", await import("../../src/app/(auth)/undangan/[token]/route")],
      ["/masuk/pulihkan", await import("../../src/app/(auth)/masuk/pulihkan/[token]/route")],
      ["/vendor/undangan", await import("../../src/app/vendor/undangan/[token]/route")],
    ] as const;
    const nonce = "bm9uY2UtZm9yLXRlc3Q=";
    for (const [base, route] of routes) {
      const res = route.GET(new Request(`https://app.test${base}/${TOKEN}`, { headers: { "content-security-policy": `script-src 'self' 'nonce-${nonce}'` } }));
      const html = await res.text();
      expect(html).not.toContain(TOKEN);
      expect([...res.headers.values()].join(" ")).not.toContain(TOKEN);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(html).toContain('<meta name="referrer" content="no-referrer">');
      const script = /<script nonce="([^"]*)">([^<]*)<\/script>/.exec(html)!;
      expect(script[1]).toBe(nonce);
      const moved = vi.fn();
      new Function("location", script[2])({ pathname: `${base}/${TOKEN}`, replace: moved });
      expect(moved).toHaveBeenCalledWith(`${base}#${TOKEN}`);
    }
    // No nonce in the request (no CSP): the script carries an empty nonce and the page stays token-free.
    expect(await routes[0][1].GET(new Request(`https://app.test/undangan/${TOKEN}`)).text()).toContain('<script nonce="">');
  });
});

describe("the server actions accept the posted token; one neutral answer otherwise", () => {
  const staffInfo = { email: "dewi@klinik-sintetis.test", displayName: "Dewi FO", clinic: "PT Klinik Sintetis", roles: ["front_office"] };

  it("viewInvitationAction: the invitation for the posted token, per session state", async () => {
    m.lookupInvite.mockResolvedValue(staffInfo);
    const v = await invitation.viewInvitationAction(TOKEN);
    expect(m.lookupInvite).toHaveBeenCalledWith(expect.anything(), TOKEN);
    expect(v).toMatchObject({ kind: "open", owner: false, displayName: "Dewi FO", clinic: "PT Klinik Sintetis", email: staffInfo.email, session: "anonymous" });
    expect(JSON.stringify(v)).not.toContain(TOKEN);

    m.session = { gate: "ok" };
    m.ownEmail = "DEWI@klinik-sintetis.test";
    expect(await invitation.viewInvitationAction(TOKEN)).toMatchObject({ session: "ok" });
    m.ownEmail = "lain@klinik-sintetis.test";
    expect(await invitation.viewInvitationAction(TOKEN)).toMatchObject({ session: "other", signedIn: "lain@klinik-sintetis.test" });
    m.session = { gate: "needs_second_factor" };
    m.ownEmail = staffInfo.email;
    expect(await invitation.viewInvitationAction(TOKEN)).toMatchObject({ session: "unfinished" });
  });

  it("viewInvitationAction: the first-Owner invitation; unknown, used or expired and malformed are one 'gone'", async () => {
    m.lookupInvite.mockResolvedValue(null);
    m.lookupOwnerInvite.mockResolvedValueOnce({ email: "owner@klinik-sintetis.test", displayName: "Rina", clinic: "PT Klinik Sintetis" });
    expect(await invitation.viewInvitationAction(TOKEN)).toMatchObject({ kind: "open", owner: true, displayName: "Rina" });
    m.lookupOwnerInvite.mockResolvedValue(null);
    expect(await invitation.viewInvitationAction(OTHER)).toEqual({ kind: "gone" });
    m.lookupInvite.mockClear();
    for (const bad of ["pendek", `${TOKEN}/x`, 42, null]) expect(await invitation.viewInvitationAction(bad)).toEqual({ kind: "gone" });
    expect(m.lookupInvite).not.toHaveBeenCalled();
  });

  it("acceptAction / acceptSignedInAction take the token from the posted form", async () => {
    m.lookupOwnerInvite.mockResolvedValue(null);
    m.acceptWithNewAccount.mockResolvedValue(true);
    const pw = "perahu layar menepi 2027";
    expect(await redirected(invitation.acceptAction({}, form({ token: TOKEN, password: pw, confirm: pw })))).toBe("/masuk?undangan=diterima");
    expect(m.acceptWithNewAccount).toHaveBeenCalledWith(expect.anything(), expect.anything(), TOKEN, pw);
    m.acceptWithNewAccount.mockResolvedValue(null);
    expect(await invitation.acceptAction({}, form({ token: OTHER, password: pw, confirm: pw }))).toEqual({
      error: "Undangan sudah tidak berlaku. Sudah pernah menerimanya? Langsung masuk saja. Jika belum, minta undangan baru.",
    });
    expect(await invitation.acceptAction({}, form({ password: pw, confirm: pw }))).toEqual({ error: "Undangan tidak valid." });
    // ACCESS-01: an invitation with two roles that one person may not hold says so, instead of "no longer valid"
    m.acceptWithNewAccount.mockRejectedValue(new CommandError("ERR_ROLE_CONFLICT"));
    expect(await invitation.acceptAction({}, form({ token: TOKEN, password: pw, confirm: pw }))).toEqual({ error: expect.stringContaining("dua peran yang tidak boleh dipegang satu orang") });

    m.session = { gate: "ok", userId: "u-1" } as never;
    expect(await redirected(invitation.acceptSignedInAction({}, form({ token: TOKEN })))).toBe("/saya/klinik");
    expect(m.acceptInvite).toHaveBeenCalledWith(expect.anything(), TOKEN, "u-1");
  });

  it("viewRecoveryAction / recoverAction take the posted token; anything unusable is the one neutral message", async () => {
    m.lookupRecovery.mockResolvedValueOnce({ accountId: "a-1", displayName: "Dewi Kasir", clinic: "PT Klinik Pulih Sintetis", email: "dewi@klinik-sintetis.test" });
    expect(await recovery.viewRecoveryAction(TOKEN)).toEqual({ displayName: "Dewi Kasir", clinic: "PT Klinik Pulih Sintetis", email: "dewi@klinik-sintetis.test" });
    expect(m.lookupRecovery).toHaveBeenCalledWith(expect.anything(), TOKEN);
    m.lookupRecovery.mockResolvedValue(null);
    expect(await recovery.viewRecoveryAction(OTHER)).toBeNull();
    expect(await recovery.viewRecoveryAction("pendek")).toBeNull();

    const pw = "camar putih terbang 2027";
    m.recoverWithLink.mockResolvedValueOnce("ok");
    expect(await redirected(recovery.recoverAction({}, form({ token: TOKEN, password: pw, confirm: pw })))).toBe("/masuk?pulihkan=selesai");
    expect(m.recoverWithLink).toHaveBeenCalledWith(expect.anything(), expect.anything(), TOKEN, pw);
    const GONE = "Tautan pemulihan tidak berlaku. Minta tautan baru ke Owner klinik Anda.";
    m.recoverWithLink.mockResolvedValueOnce("gone");
    expect(await recovery.recoverAction({}, form({ token: OTHER, password: pw, confirm: pw }))).toEqual({ error: GONE });
    expect(await recovery.recoverAction({}, form({ token: "pendek", password: pw, confirm: pw }))).toEqual({ error: GONE });
  });

  it("vendor staff-invite-lookup: name, email and roles for the posted token; 404 otherwise; never the token", async () => {
    m.lookupMemberInvite.mockResolvedValueOnce({ email: "sari@vendor-sintetis.test", name: "Sari Onboarding", roles: ["onboarding", "support"] });
    const ok = await lookup(TOKEN);
    const body = await ok.text();
    expect(ok.status).toBe(200);
    expect(JSON.parse(body)).toEqual({ ok: true, name: "Sari Onboarding", email: "sari@vendor-sintetis.test", roles: ["onboarding", "support"] });
    expect(body).not.toContain(TOKEN);
    expect(m.lookupMemberInvite).toHaveBeenCalledWith(expect.anything(), TOKEN);
    m.lookupMemberInvite.mockResolvedValue(null);
    for (const t of [OTHER, "pendek", 7]) {
      const r = await lookup(t);
      expect(r.status).toBe(404);
      expect(await r.json()).toEqual({ ok: false, code: "ERR_NOT_FOUND" });
    }
  });
});

describe("guards and the G-30 return", () => {
  it("staff-invite-lookup refuses a foreign Origin (403) and a non-JSON body (415) before any lookup", async () => {
    m.lookupMemberInvite.mockResolvedValue({ email: "sari@vendor-sintetis.test", name: "Sari", roles: ["support"] });
    const foreign = await lookup(TOKEN, { origin: "https://evil.test", "content-type": "application/json" });
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toEqual({ ok: false, code: "ERR_FORBIDDEN" });
    const noOrigin = await lookup(TOKEN, { "content-type": "application/json" });
    expect(noOrigin.status).toBe(403);
    const form = await lookup(TOKEN, { origin: "https://vendor.test", "content-type": "application/x-www-form-urlencoded" });
    expect(form.status).toBe(415);
    expect(m.lookupMemberInvite).not.toHaveBeenCalled();
  });

  it("/masuk/dipulihkan returns to the invitation only for the flag value '1' (a flag, never a token)", async () => {
    expect(await returnsToInvitation()).toBe(false);
    m.cookie = "1";
    expect(await returnsToInvitation()).toBe(true);
    m.cookie = TOKEN;
    expect(await returnsToInvitation()).toBe(false);
    const page = src("src/app/(auth)/masuk/dipulihkan/page.tsx");
    expect(page).toContain('if (await returnsToInvitation()) redirect("/undangan");');
    // The invitation sets the flag (strict, short-lived) before opening /masuk and clears it when it opens again.
    const inv = src("src/app/(auth)/undangan/invitation.tsx");
    expect(inv).toMatch(/max-age=\$\{LINK_KEEP_SECONDS\}[\s\S]*samesite=strict/);
    expect(inv.match(/onClick=\{toSignIn\}/g)).toHaveLength(2);
    expect(inv).toMatch(/returnHere\(true\);[\s\S]{0,160}location\.assign\("\/masuk"\)/);
    expect(inv).toContain("returnHere(false);");
  });
});

describe("no log line carries a token", () => {
  it("nothing above wrote either token to any console method", () => {
    const text = JSON.stringify(logged, (_k, v) => (v instanceof Error ? `${v.message} ${v.stack}` : v));
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(OTHER);
  });
});
