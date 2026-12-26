// The plan of the demo seed without a database (well under a second): who comes on which day follows the weekday of the seed, what is left of today follows its hour. Each of the
// 28 moments must find its people for every step. The seed itself runs in seed.test.ts on the day of the test; whole seeds at the 28 moments: node tests/demo/round.mjs
import { describe, expect, it } from "vitest";
import { assertTestNow } from "../../scripts/demo/guard";
import { GONE } from "../../scripts/demo/gone";
import { pastWeeks, planPast, series, type World } from "../../scripts/demo/life";
import { demoPatients, LIFE_DAYS } from "../../scripts/demo/seed";

/** A world that answers only what the plan asks. The first step of the clock stops it: nothing is written. */
function world(now: number): World {
  const today = new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
  const actor = (staffId: string) => ({ role: "owner" as const, staffId });
  const team = (n: number) => ({ doc: actor(`doc${n}`), nurse: actor(`nurse${n}`), therapist: actor(`therapist${n}`), bc: actor(`bc${n}`) });
  const any = new Map() as World["services"];
  const known = {
    day: (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10),
    b1: "b1", b2: "b2", days: LIFE_DAYS, patients: demoPatients("b1", "b2"), guests: [], page: [], steered: [], realNow: () => now,
    teams: [team(1), team(2)], fo: { b1: actor("fo1"), b2: actor("fo2") }, services: any, products: any, stock: new Map(), costs: { get: () => 1 }, pdf: () => Buffer.alloc(0),
    staff: new Proxy({}, { get: (_, name) => actor(String(name)) }), rooms: { b1: { consult: "", treat: ["", ""] }, b2: { consult: "", treat: ["", ""] } },
    to: async () => { throw new Error("planned"); },
  };
  return known as unknown as World;
}

describe("the plan of the demo seed", () => {
  const moments = [0, 1, 2, 3, 4, 5, 6].flatMap((d) => ["02", "09", "14", "21"].map((h) => `2026-12-${20 + d}T${h}:00:00+07:00`));
  it.each(moments)("finds its people at %s", async (at) => {
    const w = world(Date.parse(at));
    await expect(pastWeeks(w)).rejects.toThrow(/^planned$/);
    expect(w.guests.length).toBeGreaterThanOrEqual(2);
    expect(new Set(w.page).size).toBeGreaterThanOrEqual(3);
    // The three with photos must have been here before, and the scenes of today leave them out (today.ts).
    const photos = w.patients.flatMap((p, i) => (p.photos ? [i] : []));
    expect(photos).toHaveLength(3);
    const past = planPast(w, series(20260), 3 + GONE);
    for (const i of photos) expect(past.some((p) => p.plan.patient === i && p.plan.service !== "SVC-KONSUL"), `patient ${i}`).toBe(true);
    // Two steps on one appointment refuse each other: the patient confirmed on her page what the desk confirms the next morning (26 Dec 2026).
    expect(w.steered).toHaveLength(4);
    expect(w.page.filter((i) => w.steered.includes(i))).toEqual([]);
  });
});

it("takes another moment of seeding only from the test harness, and never one to come", () => {
  const refused = expect.objectContaining({ code: "TEST_NOW_REFUSED" });
  expect(() => assertTestNow("rls_0123456789ab", 1)).not.toThrow();
  expect(() => assertTestNow("clinic_demo", 1)).toThrow(refused);
  expect(() => assertTestNow("rls_0123456789ab", 1, {})).toThrow(refused);
  for (const behind of [-60_000, NaN]) expect(() => assertTestNow("rls_0123456789ab", behind)).toThrow(refused);
});
