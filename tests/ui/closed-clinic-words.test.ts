// A clinic whose operation is stopped by KlinikMu (ERR_TENANT_SUSPENDED) is told so. A map of sentences that has one for a missing right but none for this
// code would blame the person's role, or call the change uncertain (outside review 006, 027, 038).
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const root = "src/app/(app)";
it("every map of refusals in the clinic app has a sentence for a closed clinic", () => {
  const maps = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f))
    .map((f) => [f, readFileSync(`${root}/${f}`, "utf8")] as const).filter(([, s]) => /^\s+ERR_FORBIDDEN:/m.test(s));
  expect(maps.length).toBeGreaterThan(50);
  expect(maps.filter(([, s]) => !/ERR_TENANT_SUSPENDED|\.\.\.[A-Z]/.test(s)).map(([f]) => f)).toEqual([]);
});
