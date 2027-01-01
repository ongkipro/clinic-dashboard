// The manager's and Admin Pusat's day (walk d-lead, 24 Dec 2026): figures and forms that sent them the wrong way. Pure parts and server
// rendering; the database side of the same steps is in tests/org/staff-leaving-pages.test.ts and tests/reporting/role-home-waiting.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => null, appPool: async () => null }));

const { affectedFrom, parseAffectedFrom } = await import("../../src/app/(app)/jadwal/janji-text");
const { MoveForm } = await import("../../src/app/(app)/jadwal/janji-forms");
const { ROSTER_ROLES } = await import("../../src/app/(app)/jadwal-staf/roster-staff");
const { ROLE_LABEL } = await import("../../src/app/(app)/jadwal-staf/labels");
const { AddLeaveForm } = await import("../../src/app/(app)/jadwal-staf/forms");
const { targetProgress } = await import("../../src/app/(app)/ringkasan/cabang/model");
const { collapseReads } = await import("../../src/app/(app)/audit/collapse");
const { packageTerms } = await import("../../src/modules/packages/terms");
const { notBookable } = await import("../../src/modules/catalog/service/labels");

const U = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const ctx = { t: U(1), r: "manager", b: U(2) } as never;
const draw = (c: unknown, p: object) => renderToStaticMarkup(createElement(c as never, { ctx, ...p } as never));

describe("Janji Terdampak, back and forth", () => {
  const cause = { kind: "staff" as const, id: U(5) };
  it("the list an appointment was opened from survives its address; anything else counts as none", () => {
    expect(parseAffectedFrom(affectedFrom(cause, "2027-01-15", "2027-01-16"))).toEqual({ cause, from: "2027-01-15", to: "2027-01-16" });
    for (const v of [undefined, "", "tenaga:x~2027-01-15~2027-01-16", `tenaga:${U(5)}~2027-01-15`, `tenaga:${U(5)}~kemarin~2027-01-16`, `https://lain.test~2027-01-15~2027-01-16`]) expect(parseAffectedFrom(v), String(v)).toBeNull();
  });
  it("a move because the performer is away starts as the clinic's own reason, so no DP is forfeited by default", () => {
    const own = { id: U(9), branch: U(2), tz: "Asia/Jakarta", versionId: U(4), performerId: U(5), performers: [{ id: U(5), name: "Wulan" }, { id: U(6), name: "Putri" }], date: "2027-01-16", today: "2027-01-01",
      shown: "forfeit", depositText: "DP hangus.", clinicNote: null, byClinic: { shown: "kept", text: "DP tetap." }, back: "/jadwal" };
    expect(draw(MoveForm, own)).toContain("DP hangus.");
    const away = draw(MoveForm, { ...own, asal: affectedFrom(cause, "2027-01-15", "2027-01-16"), away: "Wulan berhalangan" });
    expect(away).toContain("DP tetap.");
    expect(away).not.toContain("DP hangus.");
    expect(away).toContain('value="Wulan berhalangan"');
  });
  it("the leave is already filled in for the person and the days", () => {
    const html = draw(AddLeaveForm, { branch: U(2), today: "2027-01-01", staff: [{ id: U(5), name: "Wulan", roles: ["therapist"] }], start: { staff: U(5), from: "2027-01-15", to: "2027-01-16" } });
    for (const v of [U(5), "2027-01-15", "2027-01-16"]) expect(html).toContain(`value="${v}"`);
  });
});

it("a pharmacist can be put on the roster", () => {
  expect(ROSTER_ROLES).toContain("pharmacist");
  for (const r of ROSTER_ROLES) expect(ROLE_LABEL[r], r).toBeTruthy();
});

it("a BC is held against the target with the closing value of every branch, not of one", () => {
  const r = { closing_value_actual: 75_445_000, closing_value_branch: 31_095_000, target: { closing_value_target: 90_000_000 } };
  expect(targetProgress(r)).toEqual({ closing_rupiah: 75_445_000, target_rupiah: 90_000_000 });
  expect(targetProgress({ ...r, target: null })).toEqual({ closing_rupiah: 0, target_rupiah: 0 });
});

it("an active treatment nobody may perform or no branch offers cannot be booked", () => {
  expect(notBookable({ performers: 0, offeredAt: [] })).toEqual(["staf", "cabang"]);
  expect(notBookable({ performers: 2, offeredAt: [] })).toEqual(["cabang"]);
  expect(notBookable({ performers: 2, offeredAt: ["Kemang"] })).toEqual([]);
});

describe("the terms of a package template", () => {
  const rule = { days: 365, dpPct: null, instalments: true };
  it("an empty validity follows the clinic's rule and is never called unlimited", () => {
    expect(packageTerms({ validityDays: null, minDpPct: null, installmentsAllowed: false }, rule)).toEqual({ days: 365, dpPct: null, validity: "365 hari (aturan klinik)", dpRule: "", instalments: "Boleh (aturan klinik)" });
    expect(packageTerms({ validityDays: null, minDpPct: null, installmentsAllowed: false }, { days: 180, dpPct: 30, instalments: false })).toMatchObject({ validity: "180 hari (aturan klinik)", dpPct: 30, dpRule: " (aturan klinik)", instalments: "Tidak" });
  });
  it("the template's own terms stand as they are", () => {
    expect(packageTerms({ validityDays: 90, minDpPct: 50, installmentsAllowed: true }, rule)).toMatchObject({ days: 90, validity: "90 hari", dpPct: 50, dpRule: "", instalments: "Boleh" });
  });
});

describe("Log Audit: a page drawn again does not fill the list", () => {
  const row = (seq: number, at: string, x: object = {}) => ({ id: U(seq), seq, at: `2026-12-24T${at}:00.000Z`, staffId: U(5), actingRole: "doctor", branchId: U(2), vendorSessionId: null, action: "clinical_read", objectKind: "examination", objectId: U(90), outcome: "success", reasonCode: "sheet_open", reason: null, ...x }) as never;
  it("joins the same read of the same thing, also between the reads of another part of it, and keeps every other row", () => {
    const rows = [row(9, "02:10"), row(8, "02:09", { reasonCode: "prescription_open" }), row(7, "02:05", { action: "clinical_write", reasonCode: "sheet_saved" }), row(6, "02:04"), row(5, "02:03", { reasonCode: "prescription_open" }), row(4, "01:55")];
    expect(collapseReads(rows).map((x) => [x.r.seq, x.times, x.since.slice(11, 16)])).toEqual([[9, 3, "01:55"], [8, 2, "02:03"], [7, 1, "02:05"]]);
  });
  it("another person, another thing, a refusal, a reason and a longer pause stand alone", () => {
    const rows = [row(9, "03:00"), row(8, "02:59", { staffId: U(6) }), row(7, "02:58", { objectId: U(91) }), row(6, "02:57", { outcome: "denied" }), row(5, "02:56", { reason: "Pasien gawat" }), row(4, "02:55", { objectId: null }), row(3, "02:40")];
    expect(collapseReads(rows)).toHaveLength(7);
  });
  it("lists without one object, and the rows of the auditor who sees no object, are joined by person and kind of reading", () => {
    const none = { objectId: null, reasonCode: "delegation_overview" };
    const rows = [row(9, "02:10", none), row(8, "02:09", none), row(7, "02:08", { ...none, reasonCode: "sheet_open" }), row(6, "02:07", { ...none, staffId: U(6) }), row(5, "02:06", { ...none, action: "clinical_write" }), row(4, "02:05", none)];
    expect(collapseReads(rows).map((x) => [x.r.seq, x.times])).toEqual([[9, 3], [7, 1], [6, 1], [5, 1]]);
  });
});
