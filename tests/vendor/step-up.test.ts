// A console write whose authenticator code is older than 10 minutes: the page asks for the code and sends the same request once more; without a code
// nothing is sent again and the person reads what to do. It never signs out and never asks twice for one press.
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { post } from "../../src/app/vendor/_lib/post";
import { onStepUp, OTHER_SESSION, SESSION_HEADER, STEP_UP_NEEDED } from "../../src/app/vendor/_lib/step-up";

// The server side of a write and of a code: who holds the cookie now, and what reached the console functions and Better Auth.
const io = vi.hoisted(() => ({ now: "session-of-b", ran: [] as string[] }));
vi.mock("../../src/app/vendor/_lib/server", () => ({
  ipHeader: () => "x-real-ip",
  vendorOrigin: () => "http://vendor.test",
  vendorAuth: async () => ({
    checkSession: async () => ({ gate: "ok", token: "t".repeat(40), sessionId: io.now }),
    auth: { handler: async () => { io.ran.push("code"); return Response.json({ ok: true }); } },
  }),
  vendorPool: async () => ({}),
}));
vi.mock("../../src/modules/vendor/notices/notices", () => ({
  saveNotice: async () => { io.ran.push("write"); return { ok: true, data: { id: "x" } }; }, updateNotice: vi.fn(), recordIncident: vi.fn(),
}));
const { POST } = await import("../../src/app/vendor/api/console/[action]/route");
const { POST: AUTH } = await import("../../src/app/vendor/api/auth/[...all]/route");

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const old = () => answer(403, { ok: false, code: "ERR_FORBIDDEN", reason: "totp_not_verified" });
let off = () => {};
afterEach(() => { off(); vi.unstubAllGlobals(); });

describe("step-up in the console", () => {
  it("asks, then sends the same request once more", async () => {
    const f = vi.fn().mockResolvedValueOnce(old()).mockResolvedValueOnce(answer(200, { ok: true, id: "x" }));
    vi.stubGlobal("fetch", f);
    const ask = vi.fn(async () => true);
    off = onStepUp(ask);
    expect(await post("notice-save", { title: "A" })).toMatchObject({ ok: true });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[1]).toEqual(f.mock.calls[0]);
  });
  it("closed without a code, no dialog on the page, or still refused: one plain message and no loop", async () => {
    const f = vi.fn(async () => old());
    vi.stubGlobal("fetch", f);
    expect(await post("notice-save", { title: "B" })).toEqual({ ok: false, message: STEP_UP_NEEDED });
    expect(f).toHaveBeenCalledTimes(1);
    off = onStepUp(async () => false);
    expect(await post("notice-save", { title: "B" })).toEqual({ ok: false, message: STEP_UP_NEEDED });
    expect(f).toHaveBeenCalledTimes(2);
    off = onStepUp(async () => true);
    expect(await post("notice-save", { title: "B" })).toEqual({ ok: false, message: STEP_UP_NEEDED });
    expect(f).toHaveBeenCalledTimes(4);
  });
  it("another refusal never asks for a code", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(403, { ok: false, code: "ERR_FORBIDDEN", reason: "role_not_held" })));
    const ask = vi.fn(async () => true);
    off = onStepUp(ask);
    expect((await post("notice-save", { title: "C" })).ok).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("the page of one sign-in, the cookie of another (a second tab signed in)", () => {
  const NOTICE = { key: "k", version: 0, kind: "gangguan", title: "Judul", body: "Isi", audience: "all", clinics: [], parts: [] };
  // The browser: the real send of the page against the real route.
  const wire = () => vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) =>
    POST(new Request(`http://vendor.test${url}`, { ...init, headers: { ...(init.headers as object), origin: "http://vendor.test" } }), { params: Promise.resolve({ action: url.split("/").at(-1)! }) })));

  it("a write from the page of A never runs as B, and says why", async () => {
    io.ran = []; io.now = "session-of-b"; wire();
    off = onStepUp(async () => true, "session-of-a");
    expect(await post("notice-save", NOTICE)).toEqual({ ok: false, message: OTHER_SESSION });
    expect(io.ran).toEqual([]);
    io.now = "session-of-a";
    expect((await post("notice-save", NOTICE)).ok).toBe(true);
    expect(io.ran).toEqual(["write"]);
  });
  it("B signs in while the dialog of A waits: the second sending still names the session of A, even when the page is drawn anew for B", async () => {
    io.ran = [];
    const real = (wire(), globalThis.fetch);
    const f = vi.fn().mockResolvedValueOnce(old()).mockImplementation(real);
    vi.stubGlobal("fetch", f);
    let offB = () => {};
    off = onStepUp(async () => { io.now = "session-of-b"; offB = onStepUp(async () => true, "session-of-b"); return true; }, "session-of-a");
    expect(await post("notice-save", NOTICE)).toEqual({ ok: false, message: OTHER_SESSION });
    offB();
    expect(f).toHaveBeenCalledTimes(2);
    expect(io.ran).toEqual([]);
  });
  it("a code typed on the page of A is not checked, or counted as wrong, for B", async () => {
    io.ran = []; io.now = "session-of-b";
    const code = (page?: string) => AUTH(new Request("http://vendor.test/vendor/api/auth/two-factor/verify-totp", { method: "POST", headers: page ? { [SESSION_HEADER]: page } : {}, body: "{}" }));
    const r = await code("session-of-a");
    expect([r.status, await r.json(), io.ran]).toEqual([403, { code: "OTHER_SESSION" }, []]);
    expect((await code("session-of-b")).status).toBe(200);
    expect((await code()).status).toBe(200); // the sign-in itself has no page of a session yet
    expect(io.ran).toEqual(["code", "code"]);
  });
  it("every write of the console goes through sendJson; only the link pages, which have no session, send by themselves", () => {
    const root = "src/app/vendor";
    const own = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && /fetch\([^)]*api\/console/.test(readFileSync(`${root}/${f}`, "utf8")));
    expect(own.sort()).toEqual(["_lib/link-form.tsx", "_lib/step-up.ts"]);
  });
});
