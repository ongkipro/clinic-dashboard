// scripts/release-rollback.mjs (RELEASE.md owner gate 9, HYG-AUDIT-75) against a fake Coolify API: it rolls back only to a listed image
// that is not running, then requires that image to be current and running:healthy for the settle window and the health probes to answer
// 200; Release 1 stops and waits for exited; nothing is written without --execute; the token never appears in output.
import { execFileSync } from "node:child_process";
import { mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { pickImage, run, waitDeployment, waitSettled } from "../../scripts/release-rollback.mjs";

const CUR = "b5b34ad3891f6703c2dadbee0006de8bc8ad61dc";
const PREV = "1c09dfe1cf5e8b78ea471d8e29d620324dd07aa0";
const TOKEN = "secret-token-value";
const env = { COOLIFY_URL: "https://coolify.test/", COOLIFY_APP_UUID: "app1", COOLIFY_TOKEN: TOKEN, HEALTH_URL: "https://app.test" };

type Opts = { deploy?: string[]; health?: number[]; status?: string[]; current?: string[] };
function fake(opts: Opts = {}) {
  const calls: string[] = [];
  const next = (q: (string | number)[]) => (q.length > 1 ? q.shift()! : q[0]);
  const deploy = [...(opts.deploy ?? ["queued", "in_progress", "finished"])];
  const health = [...(opts.health ?? [502, 200])];
  const status = [...(opts.status ?? ["running:healthy"])];
  const current = [...(opts.current ?? [CUR, PREV])];
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
  const fetch = async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const m = init.method ?? "GET";
    calls.push(`${m} ${url.replace("https://coolify.test", "")}${init.body ? ` ${init.body}` : ""}`);
    if (url.startsWith("https://app.test/")) return new Response("", { status: next(health) as number });
    if (init.headers?.Authorization !== `Bearer ${TOKEN}`) return json({ message: "Unauthenticated." }, 401);
    if (m === "GET" && url.endsWith("/api/v1/applications/app1")) return json({ name: "stg", status: next(status) });
    if (url.endsWith("/rollback-images")) {
      const cur = next(current) as string;
      return json({ current: cur, images: [CUR, PREV].map((tag) => ({ tag, is_current: tag === cur })) });
    }
    if (m === "POST" && url.endsWith("/rollback")) return json({ message: "queued", deployment_uuid: "dep1" });
    if (url.endsWith("/deployments/dep1")) return json({ status: next(deploy) });
    if (m === "POST" && url.includes("/stop")) return json({ message: "Application stopping request queued." });
    return json({ message: "not found" }, 404);
  };
  return { calls, fetch: fetch as unknown as typeof globalThis.fetch };
}
const quick = { deployment: { every: 0 }, health: { every: 0 }, settled: { every: 0, settle: 0 }, stopEvery: 0 };
const writes = (calls: string[]) => calls.filter((c) => c.startsWith("POST"));
const go = (argv: string[], f = fake(), e: Record<string, string> = env, waits: object = quick, log: (s: string) => void = () => {}) => run(argv, e, { fetch: f.fetch, log, waits });

describe("release-rollback", () => {
  it("picks only a listed, non-running image; a short hash must be unique", () => {
    const list = { current: CUR, images: [{ tag: CUR, is_current: true }, { tag: PREV, is_current: false }] };
    expect(pickImage(list, PREV.slice(0, 8))).toBe(PREV);
    expect(() => pickImage(list, CUR)).toThrow(/already running/);
    expect(() => pickImage({ current: PREV, images: [{ tag: PREV, is_current: false }] }, PREV)).toThrow(/already running/);
    expect(() => pickImage(list, "deadbeef")).toThrow(/not a rollback image/);
    expect(() => pickImage(list, PREV.slice(0, 4))).toThrow(/not a rollback image/); // under 7 characters
    expect(() => pickImage({ images: [] }, PREV)).toThrow(/available: none/);
    expect(() => pickImage({ images: [{ tag: "abcdef01x" }, { tag: "abcdef01y" }] }, "abcdef01")).toThrow(/ambiguous/);
  });

  it("refuses to start without its configuration, over http, or a rollback without HEALTH_URL", async () => {
    await expect(go(["plan"], fake(), {})).rejects.toThrow(/COOLIFY_URL, COOLIFY_APP_UUID, COOLIFY_TOKEN/);
    await expect(go(["plan"], fake(), { ...env, COOLIFY_URL: "http://coolify.test" })).rejects.toThrow(/must be https/);
    const noHealth = { ...env, HEALTH_URL: "" };
    await expect(go(["rollback", "--to", PREV, "--execute"], fake(), noHealth)).rejects.toThrow(/missing environment: HEALTH_URL/);
    expect(await go(["rollback", "--to", PREV], fake(), noHealth)).toBe(0); // a dry run needs no probe
  });

  it("a dry run writes nothing", async () => {
    for (const argv of [["rollback", "--to", PREV], ["stop"], ["plan"], ["rollback", "--to", PREV, "--exeucte"]]) {
      const f = fake();
      expect(await go(argv, f)).toBe(0);
      expect(writes(f.calls)).toEqual([]);
    }
  });

  it("rolls back, then requires the image current, healthy and the probes 200", async () => {
    const f = fake({ status: ["running:healthy", "running:starting", "running:healthy"], current: [CUR, CUR, PREV] });
    const out: string[] = [];
    await go(["rollback", "--to", PREV.slice(0, 8), "--execute"], f, env, quick, (s) => out.push(s));
    expect(writes(f.calls)).toEqual([`POST /api/v1/applications/app1/rollback {"commit":"${PREV}"}`]);
    expect(f.calls.filter((c) => c.includes("/deployments/dep1"))).toHaveLength(3);
    expect(f.calls.filter((c) => c.endsWith("/rollback-images")).length).toBeGreaterThanOrEqual(3); // plan + until PREV is current
    expect(f.calls.filter((c) => c.includes("app.test/api/health/db")).length).toBeGreaterThanOrEqual(2);
    expect(out.at(-1)).toMatch(/rolled back to 1c09dfe1cf5e: current image, running:healthy, health 200/);
  });

  it("fails when the deployment fails, the old image never becomes current, or the probes stay red", async () => {
    await expect(go(["rollback", "--to", PREV, "--execute"], fake({ deploy: ["failed"] }))).rejects.toThrow(/dep1 failed/);
    await expect(go(["rollback", "--to", PREV, "--execute"], fake({ deploy: ["cancelled-by-user"] }))).rejects.toThrow(/dep1 cancelled-by-user/);
    await expect(
      go(["rollback", "--to", PREV, "--execute"], fake({ current: [CUR] }), env, { ...quick, settled: { every: 0, settle: 0, limit: 0 } }),
    ).rejects.toThrow(/running b5b34ad3891f, running:healthy; not healthy on 1c09dfe1cf5e/);
    await expect(
      go(["rollback", "--to", PREV, "--execute"], fake({ health: [503] }), env, { ...quick, health: { every: 0, limit: 0 } }),
    ).rejects.toThrow(/health not 200/);
  });

  it("the settle window restarts on a non-healthy read", async () => {
    let t = 0;
    const now = () => t;
    const reads = ["running:healthy", "running:healthy", "running:starting", "running:healthy", "running:healthy", "running:healthy"];
    const api = async (_m: string, path: string) => {
      t += 50;
      return path.endsWith("/rollback-images") ? { current: PREV } : { status: reads.length > 1 ? reads.shift() : reads[0] };
    };
    await waitSettled(api, "/applications/app1", PREV, { every: 0, settle: 250, limit: 10_000, now });
    expect(reads).toHaveLength(1); // without the reset it would pass on the 4th read (2 left)
    const flap = ["running:healthy", "running:starting"];
    const api2 = async (_m: string, path: string) => ((t += 50), path.endsWith("/rollback-images") ? { current: PREV } : { status: flap[(t / 100) % 2 | 0] });
    await expect(waitSettled(api2, "/applications/app1", PREV, { every: 0, settle: 200, limit: 1_000, now })).rejects.toThrow(/not healthy/);
  });

  it("a deployment poll survives transient errors, gives up with a warning, and times out", async () => {
    let n = 0;
    const flaky = async () => (++n <= 2 ? Promise.reject(new Error("HTTP 502")) : { status: "finished" });
    expect(await waitDeployment(flaky, "dep1", { every: 0, log: () => {} })).toBe("finished");
    const down = async () => Promise.reject(new Error("HTTP 502"));
    await expect(waitDeployment(down, "dep1", { every: 0, log: () => {} })).rejects.toThrow(/may still be running: check Coolify/);
    const stuck = async () => ({ status: "in_progress" });
    await expect(waitDeployment(stuck, "dep1", { every: 0, limit: 0, log: () => {} })).rejects.toThrow(/still in_progress/);
  });

  it("Release 1 stops without docker cleanup and waits for exited", async () => {
    const f = fake({ status: ["running:healthy", "running:healthy", "exited:unhealthy"] });
    await go(["stop", "--execute"], f);
    expect(writes(f.calls)).toEqual(["POST /api/v1/applications/app1/stop?docker_cleanup=false"]);
    expect(f.calls.filter((c) => c.endsWith("/applications/app1"))).toHaveLength(3); // info, running, exited
    await expect(go(["stop", "--execute"], fake(), env, { ...quick, stopPolls: 2 })).rejects.toThrow(/did not reach exited/);
  });

  it("a wrong token surfaces the HTTP error without the token", async () => {
    const out: string[] = [];
    const err = await go(["plan"], fake(), { ...env, COOLIFY_TOKEN: "wrong-token" }, quick, (s) => out.push(s)).catch((e: Error) => e);
    expect(String(err)).toMatch(/HTTP 401/);
    expect(String(err) + out.join("\n")).not.toContain("wrong-token");
  });

  it("runs when started through a symlink (and exits non-zero on a usage error)", () => {
    const dir = mkdtempSync(join(tmpdir(), "rb-"));
    const link = join(dir, "rollback link.mjs");
    symlinkSync(resolve("scripts/release-rollback.mjs"), link);
    expect(() => execFileSync(process.execPath, [link, "nope"], { stdio: "pipe" })).toThrow(/usage: release-rollback/);
  });
});
