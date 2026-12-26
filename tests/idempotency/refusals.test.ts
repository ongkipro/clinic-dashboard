// refusals(): which database refusals become a module's own error, and which stay an unknown outcome.
import { describe, expect, it } from "vitest";
import { CommandError } from "../../src/lib/command";
import { refusals } from "../../src/modules/refusals";

class OwnError extends CommandError {}
class OtherError extends CommandError {}
const { call } = refusals(OwnError, new Set(["ERR_NOT_FOUND"]));
const failing = (e: unknown) => call(async () => { throw e; }).catch((x: unknown) => x);

describe("refusals", () => {
  it("turns a known refusal into the module's error, with its reason and status", async () => {
    const e = await failing(new Error("ERR_NOT_FOUND: patient"));
    expect(e).toBeInstanceOf(OwnError);
    expect(e).toMatchObject({ code: "ERR_NOT_FOUND", reason: "patient", http: 404 });
  });

  it("passes on everything else unchanged: an unlisted code, another module's refusal, a lost connection", async () => {
    for (const e of [new Error("ERR_FORBIDDEN: role"), new Error("ERR_NOT_FOUND"), new OtherError("ERR_NOT_FOUND", "x"), new Error("connection terminated")]) {
      expect(await failing(e)).toBe(e);
    }
  });

  it("returns the value of a call that succeeds", async () => {
    expect(await call(async () => 7)).toBe(7);
  });
});
