// The gate of every console page reads twice (who am I, then the bell and the menu counts). Access that ends between the two reads is a
// refusal, not a console without its counts; a failed read keeps the page and says so on the bell. No database.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ shell: (() => ({})) as () => unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../../src/auth/server", () => ({ createAuth: () => ({ checkSession: async () => ({ gate: "ok", token: "t" }) }) }));
vi.mock("../../src/db/rls/pool", () => ({
  openAppPool: async () => ({
    query: async (sql: string) => ({ rows: [{ r: sql.includes("vendor_console_shell") ? h.shell() : { ok: true, staff_id: "s", name: "Staf", roles: ["support"] } }] }),
  }),
}));
vi.mock("../../src/app/vendor/_lib/sign-out", () => ({ VendorSignOut: () => null }));
import { consoleGate } from "../../src/app/vendor/_lib/server";
import { ConsoleShell } from "../../src/app/vendor/_lib/shell";

beforeEach(() => {
  for (const [k, v] of Object.entries({ VENDOR_URL: "https://vendor.test.local", AUTH_DATABASE_URL: "x", VENDOR_DATABASE_URL: "x", BETTER_AUTH_SECRET: "x" })) vi.stubEnv(k, v);
});

it("access that ended before the second read is refused", async () => {
  h.shell = () => ({ ok: false, code: "ERR_FORBIDDEN", reason: "vendor_staff_inactive" });
  expect(await consoleGate()).toEqual({ kind: "refused", reason: "vendor_staff_inactive" });
  h.shell = () => ({ ok: false, code: "ERR_FORBIDDEN", reason: "no_session" });
  expect(await consoleGate()).toEqual({ kind: "signed-out" });
});

it("a failed read keeps the page; the closed bell says that it could not be read", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  h.shell = () => { throw new Error("down"); };
  const g = await consoleGate();
  log.mockRestore();
  if (g.kind !== "ok") throw new Error(g.kind);
  const bell = (user: typeof g.user) => /<summary[^>]*aria-label="(Perlu ditangani[^"]*)"[\s\S]*?<\/summary>/.exec(renderToStaticMarkup(ConsoleShell({ user, current: "/vendor", children: null })))!;
  expect(bell(g.user)[1]).toBe("Perlu ditangani, belum dapat dimuat");
  expect(bell(g.user)[0]).toContain(">!<");
  expect(bell({ ...g.user, around: { todo: {}, clinics: [] } })[1]).toBe("Perlu ditangani");
});
