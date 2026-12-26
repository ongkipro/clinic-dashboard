// States that contradicted each other on the staff, privacy and compliance pages (AGY picture test, 24 December): a result is not "reached" on too
// few answers, a request nobody holds is not being worked on, a paper that still holds is not "habis", an unset rule is not shown as "Aktif".
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { paperStatus } from "../../src/app/(app)/kepatuhan/dokumen/wording";
import { mark } from "../../src/app/(app)/kepatuhan/mutu/labels";
import { stateOf } from "../../src/app/(app)/privasi/permintaan/model";
import { headOf, kindUnder, titleOf } from "../../src/app/(app)/saya/permintaan/labels";
import type { OwnRequest } from "../../src/modules/approvals/own-requests";
import type { QualityResult } from "../../src/modules/safety/quality";

vi.mock("server-only", () => ({}));
vi.mock("../../src/app/(app)/privasi/lewat-masa-simpan/actions", () => ({ expireAction: async () => ({}), noticeAction: async () => ({}), ruleAction: async () => ({}) }));

describe("states of the admin pages", () => {
  const survey = { indicator: "satisfaction", observed: 355, met: 1190, respondents: 40 } as QualityResult;
  it("a good score on too few answers is not reached yet", () => {
    expect(mark(survey, 70)).toEqual({ tone: "warning", label: "Belum cukup data" });
    expect(mark({ ...survey, respondents: 59 }, 70)).toEqual({ tone: "success", label: "Tercapai" });
  });
  it("a request in progress without an officer waits for one", () => {
    expect(stateOf("in_progress", false).label).toBe("Menunggu petugas");
    expect(stateOf("in_progress", true).label).toBe("Diproses");
    expect([stateOf("received", false).label, stateOf("closed", false).label]).toEqual(["Diterima", "Ditutup"]);
  });
  it("a paper that still holds ends soon; one past its date has ended", () => {
    expect(paperStatus({ validUntil: "2027-01-05", daysLeft: 11 }).label).toMatch(/^Segera habis/);
    expect(paperStatus({ validUntil: "2026-12-01", daysLeft: -24 }).label).toMatch(/^Sudah habis/);
  });
  it("the retention rule nobody decided offers no answer of its own", async () => {
    const { RuleForm } = await import("../../src/app/(app)/privasi/lewat-masa-simpan/form");
    const draw = (months: number | null) => renderToStaticMarkup(h(RuleForm, { ctx: { t: "t", r: "owner", b: "" } as never, months, today: "2026-12-25", proposal: 24 }));
    expect(draw(null)).toContain("Belum dipilih");
    expect(draw(null)).toContain('name="months"');
    expect(draw(12)).toMatch(/value="on"/);
  });
  it("a changed setting is named by the setting, another request by its kind", () => {
    const base = { source: "approval", kind: "setting_change_owner", about: { setting: "SET-11" } } as OwnRequest;
    expect(headOf(base)).not.toBe(titleOf(base));
    expect(kindUnder(base)).toBe(titleOf(base));
    const plain = { ...base, about: null } as OwnRequest;
    expect([headOf(plain), kindUnder(plain)]).toEqual([titleOf(plain), null]);
  });
});
