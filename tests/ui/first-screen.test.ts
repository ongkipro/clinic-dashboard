// "/" for an account without a usable role or branch (P19): a screen that says whose account it is, what is missing, who can
// add it, and offers a way out; every other account is sent on. And the demo staff names carry no role: a page that needs it prints it beside the name.
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ shell: { kind: "blocked" } as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  useRouter: () => ({ replace: () => undefined, refresh: () => undefined }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({ ownSecurity: async () => ({ email: "baru@klinik-sintetis.test" }) }) }));
vi.mock("../../src/components/shell/data", () => ({ loadShell: async () => at.shell }));

const { default: Home } = await import("../../src/app/page");

// The page's own Suspense child, run as the server runs it: a redirect inside it is thrown.
async function open(): Promise<string> {
  const gate = (await Home()).props.children as ReactElement<object, () => Promise<ReactElement>>;
  const stream = await renderToReadableStream(await gate.type());
  await stream.allReady;
  return new Response(stream).text();
}

beforeEach(() => {
  vi.stubEnv("AUTH_DATABASE_URL", "postgres://unused");
  vi.stubEnv("APP_DATABASE_URL", "postgres://unused");
});

describe("the first screen", () => {
  it("an account without a role or branch: heading, account, reason, who can help, and Keluar as a button", async () => {
    at.shell = { kind: "blocked" };
    const html = await open();
    expect(html.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe("Akun belum siap dipakai");
    expect(html).toContain("<strong>baru@klinik-sintetis.test</strong>");
    expect(html).toContain("Akun Anda belum punya peran atau cabang aktif.");
    expect(html).toContain("Owner atau Admin Pusat klinik Anda dapat menambahkannya.");
    const button = html.match(/<button[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(button).toHaveLength(1);
    expect(button[0]).toContain("Keluar");
    expect(button[0]).toMatch(/class="[^"]*\bborder-border bg-background\b/); // the outline variant; every variant has `border`
  });

  it("a session gate and a role each go on to their own page", async () => {
    at.shell = { kind: "redirect", to: "/terkunci" };
    await expect(open()).rejects.toMatchObject({ to: "/terkunci" });
    at.shell = { kind: "ok", context: { role: "owner" } };
    await expect(open()).rejects.toMatchObject({ to: "/ringkasan/owner" });
  });
});

it("demo staff names are names only, without the role in brackets", () => {
  const seed = readFileSync(new URL("../../scripts/demo/seed.ts", import.meta.url), "utf8");
  const names = [...(/const ROLE_DISPLAY_NAMES[^{]*\{([^}]*)\}/.exec(seed)?.[1] ?? "").matchAll(/: "([^"]+)"/g)].map((m) => m[1]);
  expect(names).toHaveLength(16);
  expect(new Set(names).size).toBe(16);
  expect(names.filter((n) => /[()]/.test(n))).toEqual([]);
});
