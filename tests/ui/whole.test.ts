// What reads as one thing stays on one line, by the drawing alone (components/templates/whole.tsx, NH-34, DT-02, DT-12); and the shared parts that show it.
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkRow } from "../../src/components/templates/rows";
import { whole } from "../../src/components/templates/whole";

const units = (s: string) => [...html(h("p", null, whole(s))).matchAll(/<span data-whole=""[^>]*>([^<]*)<\/span>/g)].map((m) => m[1]);
const text = (node: ReactNode) => html(h("p", null, node)).replace(/<[^>]*>/g, "");

describe("whole", () => {
  it("keeps a date, a time with its zone, a record number and a numbered room together, with the mark behind them", () => {
    expect(units("Rp750.000 · Cabang Kemang · Diajukan 28 Des 2026, 19.44 WIB")).toEqual(["28 Des 2026,", "19.44 WIB"]);
    expect(units("RM-000004 · Konsultasi Dokter")).toEqual(["RM-000004"]);
    expect(units("Sab, 2 Jan · 09.00–09.30 WITA")).toEqual(["2 Jan", "09.00–09.30 WITA"]);
    expect(units("Total 1–30 Nov 2026")).toEqual(["1–30 Nov 2026"]);
    expect(units("Ruang Tindakan 1")).toEqual(["Ruang Tindakan 1"]);
    expect(units("batas 30 Desember 2026, 10.00 WIB.")).toEqual(["30 Desember 2026,", "10.00 WIB."]);
    expect(units("28 Des 2026, 19.15.22 WIB")).toEqual(["28 Des 2026,", "19.15.22 WIB"]); // the audit log says the second
  });
  it("leaves money, amounts and other words alone, and gives a node back as it is", () => {
    for (const s of ["Rp10.000", "3 Maskara", "12 Sepatu", "Ruang tunggu", "Laser 2 kali", ""]) expect(whole(s)).toBe(s);
    const node = h("b", null, "28 Des 2026");
    expect(whole(node)).toBe(node);
  });
  it("changes no character: no space becomes a non-breaking one", () => {
    const s = "RM-000004 · 28 Des 2026, 19.44 WIB (31 Des 2026)";
    expect(text(whole(s))).toBe(s);
  });
  it("the time of a worklist row may go to a second line; it is never cut at the edge of the card", () => {
    const out = html(h(WorkRow, { name: "Cuti Satu", lead: "Sab, 2 Jan · 09.00–09.30 WIB" }));
    expect(out).toMatch(/<span class="tabular min-w-0 max-w-full[^"]*">/);
    expect(out).toContain(">09.00–09.30 WIB</span>");
  });
});
