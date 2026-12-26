// DECIDED-q-ux UX-1 and UX-8: on Hari Ini and Ruang a visit is one short row that names its step; the ten steps open in place, one visit at a
// time; red is only for a fault, never for work that is still to be done.
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { blockerTone } from "../../src/app/(app)/apotek/labels";
import { standing, dayCount } from "../../src/app/(app)/hari-ini/standing";
import { WorkRow } from "../../src/components/templates/rows";
import { OneVisitOpen, VisitLine, VisitMore } from "../../src/components/visit-track/visit-line";
import { VisitTrack } from "../../src/components/visit-track/visit-track";
import { BLOCKER_COPY, STEP_COLUMNS, trackStates, type Visit } from "../../src/modules/visits/visits";

const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const visit = (o: Partial<Visit> = {}): Visit => ({
  ...Object.fromEntries(STEP_COLUMNS.map((c) => [c, "not_started"])), id: "v1", appointmentId: null, patientId: "p1", patientName: "Bella", patientMrn: "RM-1",
  startsAt: null, checkedInAt: new Date("2026-12-24T01:15:00Z"), closedAt: null, blocker: null, ...o,
} as Visit);
const at = (v: Visit, held = false, closes = false) => standing(v, trackStates(v), held, closes);

describe("the step a row names", () => {
  it("the step in progress, else the one after the last finished one", () => {
    expect(at(visit({ intake: "done", doctor: "in_progress" }))).toEqual({ at: "Dokter", note: "Sedang diperiksa dokter" });
    expect(at(visit({ intake: "done", doctor: "done" }))).toEqual({ at: "Pilihan", note: "Menunggu pilihan pasien" });
    expect(at(visit({ intake: "done" }))).toEqual({ at: "Dokter", note: "Menunggu dokter" });
  });
  it("medicine and bill that are still to come are amber, and the row names their step", () => {
    const paid = { intake: "done", doctor: "done", selection: "done", consent: "done", payment: "done" } as const;
    expect(at(visit({ ...paid, preparation: "not_needed", treatment: "not_needed", dispensing: "in_progress" }))).toMatchObject({ at: "Serahkan", note: BLOCKER_COPY.pending_dispensing, tone: "warning" });
  });
  it("a blocker somebody wrote is a fault: red", () => {
    expect(at(visit({ intake: "done", doctor: "in_progress", blocker: "Alat rusak" }))).toMatchObject({ at: "Dokter", note: "Alat rusak", tone: "danger" });
  });
  it("only what can be closed says so", () => {
    const done = Object.fromEntries(STEP_COLUMNS.map((c) => [c, "done"])) as Partial<Visit>;
    expect(at(visit(done), false, true)).toEqual({ at: "Selesai", note: "Tinggal ditutup" });
    expect(at(visit(done)).note).toBeNull();
    // examined, and the plan left nothing to choose: the row whose button is Tutup Kunjungan does not wait for a choice
    const examined = visit({ intake: "done", doctor: "done" });
    expect(standing(examined, trackStates(examined), false, true, true)).toEqual({ at: "Selesai", note: "Tinggal ditutup" });
    expect(standing(examined, trackStates(examined), false, false, true)).toMatchObject({ at: "Pilihan" });
  });
});

describe("the row", () => {
  const v = visit({ intake: "done", doctor: "in_progress" });
  const t = trackStates(v);
  const row = html(h(OneVisitOpen, null, h(WorkRow, {
    name: "Bella", mid: h(VisitLine, { id: "v1", name: "Bella", at: "Dokter", states: t.states, note: "Sedang berjalan" }),
    children: h(VisitMore, { id: "v1", children: h(VisitTrack, { states: t.states }) }),
  } as never)));
  it("says the step in words and is closed at first: no ten-step track in the page", () => {
    expect(row.replace(/<[^>]+>/g, "")).toContain("Dokter, langkah 3 dari 10");
    expect(row).toContain('aria-expanded="false"');
    expect(row).not.toContain("data-slot=\"visit-more\"");
    expect(row.match(/data-state="/g)).toHaveLength(10); // the thin bar
  });
});

describe("red only for a fault (UX-8)", () => {
  const track = (waits: boolean) => html(h(VisitTrack, { states: {}, blocker: "Obat belum diserahkan", waits } as never));
  it("the text under the track", () => {
    expect(track(true)).toContain('data-tone="warning"');
    expect(track(true)).not.toContain("--danger");
    expect(track(false)).toContain('data-tone="danger"');
  });
  it("Siapkan and Serahkan: waiting for the desk or the doctor is amber; an expired prescription, a special item and a missing batch stay red", () => {
    for (const b of ["payment_unpaid", "not_billed", "partly_billed", "prescription_unsigned"] as const) expect(blockerTone(b), b).toBe("warning");
    for (const b of ["prescription_expired", "patient_specific"] as const) expect(blockerTone(b as never), b).toBe("blocked");
  });
});

it("the day card counts today only; who went home before anything was done is named and is no finished visit", () => {
  expect(dayCount({ closed: 3, gone: 2, open: 0, arrivals: 5, missed: 0 })).toEqual({ done: 1, all: 6, line: "0 sedang berjalan · 5 belum datang · 2 pulang sebelum dilayani" });
  expect(dayCount({ closed: 1, open: 1, arrivals: 2, missed: 1 })).toEqual({ done: 1, all: 4, line: "1 sedang berjalan · 2 belum datang, 1 lewat jamnya" });
});
