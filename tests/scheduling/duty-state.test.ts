// Bertugas Hari Ini and the lists of Jadwal: what the clock makes of a shift and of an appointment.
import { describe, expect, it } from "vitest";
import { overdue } from "../../src/app/(app)/jadwal/labels";
import { dutyState } from "../../src/modules/scheduling/rosters/duty";

describe("dutyState", () => {
  const s = (hours: [string, string][], away = false) => ({ away, hours: hours.map(([starts, ends]) => ({ starts, ends })) });
  it("the morning and the evening shift are not both on duty", () => {
    expect(dutyState(s([["08:00", "14:30"]]), "10:00")).toEqual({ state: "on" });
    expect(dutyState(s([["15:00", "20:30"]]), "10:00")).toEqual({ state: "later", next: "15:00" });
    expect(dutyState(s([["08:00", "14:30"]]), "14:30")).toEqual({ state: "over" });
  });
  it("between two shifts the next start counts; until midnight stays on duty; away wins", () => {
    expect(dutyState(s([["08:00", "11:00"], ["15:00", "20:00"]]), "12:00")).toEqual({ state: "later", next: "15:00" });
    expect(dutyState(s([["15:00", "00:00"]]), "23:00")).toEqual({ state: "on" });
    expect(dutyState(s([["15:00", "24:00"]]), "23:00")).toEqual({ state: "on" });
    expect(dutyState(s([["08:00", "14:30"]], true), "10:00")).toEqual({ state: "away" });
  });
});

describe("overdue", () => {
  const at = (t: string) => new Date(`2026-12-24T${t}:00Z`);
  const now = at("10:00").getTime();
  it("only an appointment that can still happen, after its time or after the later time she gave", () => {
    expect(overdue({ state: "confirmed", startsAt: at("08:45") }, now)).toBe(true);
    expect(overdue({ state: "booked", startsAt: at("10:15") }, now)).toBe(false);
    expect(overdue({ state: "booked", startsAt: at("08:45"), expectedAt: at("10:30") }, now)).toBe(false);
    for (const state of ["arrived", "cancelled", "rescheduled", "no_show", "held"]) expect(overdue({ state, startsAt: at("08:45") }, now), state).toBe(false);
  });
});
