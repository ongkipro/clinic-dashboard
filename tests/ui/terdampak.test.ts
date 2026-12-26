// Janji Terdampak without a database (FF-2): the groups, the times that are offered, and the messages to copy (no reason, no name of a treatment).
import { describe, expect, it } from "vitest";
import { groups, movedText, offers, offersText, outageTime, replacedText } from "../../src/app/(app)/jadwal/terdampak/model";
import type { AffectedRow } from "../../src/modules/scheduling/outages/outages";
import type { Openings } from "../../src/modules/scheduling/booking/booking";

const TZ = "Asia/Jakarta";
const at = (d: string, t: string) => new Date(`${d}T${t}:00+07:00`);
const row = (id: string, phase: AffectedRow["phase"], more: Partial<AffectedRow> = {}) => ({
  id, phase, startsAt: at("2027-01-04", "10:00"), endsAt: at("2027-01-04", "11:00"), versionId: "v", options: [], place: null, ...more,
}) as AffectedRow;
const start = (d: string, t: string, staff: string[], rooms = ["r1"]) => ({ startsAt: at(d, t), endsAt: new Date(at(d, t).getTime() + 3_600_000), staff, rooms: { treatment: rooms }, devices: {} });
const open = (starts: Openings["starts"]): Openings => ({ starts, staff: { a: "Wulan Sari", b: "Putri Handayani" }, rooms: { r1: "Ruang 1", r2: "Ruang 2" }, devices: {} });
const now = at("2027-01-04", "08:00");
const said = (x: { startsAt: Date }[]) => x.map((o) => o.startsAt.toISOString());

describe("groups", () => {
  it("splits what somebody can take over from what needs another time", () => {
    const o = [{ id: "a", name: "Wulan Sari" }];
    const g = groups([row("1", "open", { options: o }), row("2", "open"), row("3", "here", { options: o }), row("4", "tell"), row("5", "done"), row("6", "plan")], "staff");
    expect([g.swap, g.offer, g.tell, g.done, g.plan].map((x) => x.map((r) => r.id))).toEqual([["1", "3"], ["2"], ["4"], ["5"], ["6"]]);
    expect(groups([row("1", "open", { place: "Ruang 2" }), row("2", "open", { options: o })], "room")).toMatchObject({ swap: [{ id: "1" }], offer: [{ id: "2" }] });
  });
});
describe("offers", () => {
  it("takes the nearest hour of its own day, then of the next days", () => {
    const x = open([start("2027-01-04", "09:00", ["a"]), start("2027-01-04", "17:00", ["a"]), start("2027-01-05", "10:00", ["a"]), start("2027-01-06", "14:00", ["a"]), start("2027-01-07", "10:00", ["a"])]);
    expect(said(offers([row("1", "open")], { v: x }, TZ, now)["1"])).toEqual([at("2027-01-04", "09:00"), at("2027-01-05", "10:00"), at("2027-01-06", "14:00")].map((d) => d.toISOString()));
  });
  it("offers nothing that is over, and one place to one patient only", () => {
    const x = open([start("2027-01-04", "07:00", ["a"]), start("2027-01-05", "10:00", ["a", "b"], ["r1"]), start("2027-01-05", "15:00", ["b"])]);
    const o = offers([row("1", "open"), row("2", "open")], { v: x }, TZ, now);
    expect(said(o["1"])).toEqual([at("2027-01-05", "10:00"), at("2027-01-05", "15:00")].map((d) => d.toISOString()));
    expect(o["2"]).toEqual([]); // the second person is free at 10.00, the only room is not
  });
  it("offers nothing when the service is gone", () => expect(offers([row("1", "open", { versionId: null })], {}, TZ, now)["1"]).toEqual([]));
});
describe("words", () => {
  it("name the time and the colleague, never why or what for", () => {
    const list = [{ startsAt: at("2027-01-05", "10:00"), staffId: "a", name: "Wulan Sari" }];
    const all = [replacedText("Klinik Kemang", at("2027-01-04", "10:00"), TZ, "Wulan Sari"), offersText("Klinik Kemang", at("2027-01-04", "10:00"), TZ, list), offersText("Klinik Kemang", at("2027-01-04", "10:00"), TZ, []), movedText("Klinik Kemang", at("2027-01-05", "10:00"), TZ, "Wulan Sari")];
    expect(all[1]).toContain("1. Selasa, 5 Jan 2027 jam 10.00 WIB");
    for (const t of all) expect(t).not.toMatch(/sakit|izin|cuti|facial|laser|dokter|—/i);
  });
  it("say when an outage ends", () => {
    const o = (from: Date, until: Date | null) => outageTime({ from, until, kind: "staff" }, "2027-01-04", TZ, now);
    expect(o(at("2027-01-04", "07:30"), at("2027-01-05", "00:00"))).toBe("Sejak 07.30 sampai akhir hari");
    expect(o(at("2027-01-04", "13:00"), at("2027-01-04", "15:00"))).toBe("Mulai 13.00 sampai 15.00");
    expect(o(at("2027-01-04", "07:30"), null)).toBe("Sejak 07.30 sampai dikabari lagi");
  });
});
