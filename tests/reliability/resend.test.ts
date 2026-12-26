// The same action is not sent more than a hundred times a second when the server is there but this request is cut off each time.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { onStuck, pacedActions, pause, stuck } from "../../src/lib/resend";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const action = { method: "POST", headers: { "next-action": "a1" } };

it("repeats wait 1, 2, 4 ... 30 s, the line is told once, and an answer ends it", async () => {
  let cut = true;
  const real = vi.fn(async () => { if (cut) throw new TypeError("Failed to fetch"); return new Response("ok"); });
  const send = pacedActions(real as unknown as typeof fetch);
  const tell = vi.fn();
  const off = onStuck(tell);
  // Next's loop: a rejection, a check that succeeds, the same action again
  const loop = (async () => { for (;;) { try { return await send("/x", action); } catch { /* again */ } } })();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(real.mock.calls.length).toBeLessThanOrEqual(5);
  expect(real.mock.calls.length).toBeGreaterThan(3);
  expect(stuck()).toBe(true);
  expect(tell).toHaveBeenCalledTimes(1);
  cut = false;
  await vi.advanceTimersByTimeAsync(30_000);
  expect((await loop).status).toBe(200);
  expect(stuck()).toBe(false);
  off();
  expect([1, 2, 3, 6, 7, 40].map(pause)).toEqual([0, 1000, 2000, 16_000, 30_000, 30_000]);
});

it("leaves every other request alone, and a cancelled action is not a lost one", async () => {
  const real = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
  const send = pacedActions(real as unknown as typeof fetch);
  for (let i = 0; i < 5; i++) await expect(send("/x", { method: "GET" })).rejects.toThrow();
  const gone = pacedActions(async () => { throw new DOMException("", "AbortError"); });
  for (let i = 0; i < 5; i++) await expect(gone("/x", action)).rejects.toThrow();
  expect(stuck()).toBe(false);
});
