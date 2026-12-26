// The one log line of a failure (src/lib/log.ts), the request line of the server and the code an error page shows.
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FailureCode } from "../../src/components/ui/failure-code";
import { onRequestError, register } from "../../src/instrumentation";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { logFailure } from "../../src/lib/log";

const TYPED = "Siti Aminah 081234567890";
const said = () => vi.spyOn(console, "error").mockImplementation(() => {});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("logFailure", () => {
  it("says what failed, the kind, the database's code and the ids given; never the message or an odd value", () => {
    const log = said();
    const e = Object.assign(new TypeError(`bad value ${TYPED}`), { code: "23505", detail: TYPED, digest: "2841937465" });
    logFailure("staf: list", e, { tenant: "t-1", export: null });
    logFailure("staf: list", Object.assign(new Error("x"), { code: TYPED, digest: { a: TYPED } }));
    logFailure("staf: list", TYPED);
    expect(log.mock.calls).toEqual([
      ["staf: list", { error: "TypeError", code: "23505", digest: "2841937465", tenant: "t-1" }],
      ["staf: list", { error: "Error" }],
      ["staf: list", { error: "unknown" }],
    ]);
  });

  it("is what the code uses: no line that says only the error's name", () => {
    // these two write their own line, with a code beside the name
    const files = globSync("src/**/*.{ts,tsx}", { cwd: join(import.meta.dirname, "../..") });
    const bare = files.filter((f) => /console\.error\([^;]*instanceof Error \? \w+\.name/.test(readFileSync(join(import.meta.dirname, "../..", f), "utf8")));
    expect(bare.sort()).toEqual(["src/modules/messaging/inbox/inbox.ts", "src/modules/public-api/handler.ts"]);
  });
});

describe("the server's own line", () => {
  it("a failed request: the route's pattern and the code of the page, never the address", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const log = said();
    await onRequestError(Object.assign(new Error(TYPED), { digest: "77" }), { path: `/pasien?q=${TYPED}`, method: "GET", headers: {} },
      { routerKind: "App Router", routePath: "/pasien", routeType: "render", renderSource: "react-server-components", revalidateReason: undefined });
    expect(log.mock.calls).toEqual([["request failed", { route: "/pasien", type: "render", method: "GET", error: "Error", digest: "77" }]]);
  });

  it("a broken key file is refused at the start", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kek-"));
    try {
      writeFileSync(join(dir, "kek"), "not a key\n", { mode: 0o600 });
      vi.stubEnv("NEXT_RUNTIME", "nodejs");
      vi.stubEnv("KEK_FILE", join(dir, "kek"));
      setKekRingForTests(undefined);
      await expect(register()).rejects.toThrow(/KEK|key/i);
    } finally {
      setKekRingForTests(undefined);
      rmSync(dir, { recursive: true });
    }
  });

  it("a partial WhatsApp set is refused at the start", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("CLINIC_SITE_DOMAIN", "klinik.test");
    vi.stubEnv("WHATSAPP_GRAPH_VERSION", "v23.0");
    vi.resetModules();
    await expect((await import("../../src/instrumentation")).register()).rejects.toThrow(/WHATSAPP/);
  });
});

describe("FailureCode", () => {
  const html = (error: unknown) => renderToStaticMarkup(createElement(FailureCode, { error }));
  it("shows the digest and nothing else of the error", () => {
    const out = html(Object.assign(new Error(TYPED), { digest: "2841937465" }));
    expect(out).toContain("2841937465");
    expect(out).toContain("Kode");
    expect(out).not.toContain("Siti");
    for (const e of [new Error(TYPED), null, undefined, { digest: TYPED }]) expect(html(e)).toBe("");
  });

  it("every error page hands its error on", () => {
    const root = join(import.meta.dirname, "../..");
    const pages = globSync("src/app/**/{error,global-error}.tsx", { cwd: root });
    expect(pages.length).toBeGreaterThan(70);
    const silent = pages.filter((f) => {
      const src = readFileSync(join(root, f), "utf8");
      return !/error=\{|FailureCode|digest/.test(src) && !/export \{ default \} from/.test(src);
    });
    expect(silent.sort()).toEqual(["src/app/layar-antrean/[token]/error.tsx", "src/app/layar-kehadiran/[token]/error.tsx"]); // the TV and the code screen: they try again by themselves, nobody reads a code there
  });
});
