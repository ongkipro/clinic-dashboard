import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CalendarPanel } from "../../src/components/ui/form-date";
import { buildDateRangePresets } from "../../src/components/ui/form-date-range";
import { formatDateId, parseIsoDate, parseUserDateInput, shiftIsoDays } from "../../src/components/ui/form-date";
import { formatDateTimeId, parseIsoDateTime, parseIsoTime, parseUserDateTimeInput, parseUserTimeInput, sanitizeTimeDraft } from "../../src/components/ui/form-time";
import { formatMonthId, parseIsoMonth, parseUserMonthInput } from "../../src/components/ui/form-month";

describe("calendar navigation", () => {
  const calendar = (props: Partial<Parameters<typeof CalendarPanel>[0]>) => renderToStaticMarkup(h(CalendarPanel, {
    viewY: 2026, viewM: 12, todayIso: "2026-12-29", onViewChange() {}, onSelectDate() {}, ...props,
  }));
  const buttons = (out: string) => out.match(/<button\b[^>]*>/g) ?? [];
  const stops = (out: string) => buttons(out).filter((b) => !/disabled=|tabindex="-1"/i.test(b));
  it("Tab reaches month after year, and leaves the date list in one step", () => {
    const years = stops(calendar({ birth: true, max: "2026-12-29", viewY: 1996 }));
    expect(years.filter((b) => b.includes("data-year="))).toEqual([expect.stringContaining('data-year="1996"')]);
    expect(years.filter((b) => b.includes("aria-pressed="))).toHaveLength(2);
    const days = stops(calendar({ selected: "2026-12-20" })).filter((b) => b.includes("data-date="));
    expect(days).toEqual([expect.stringContaining('data-date="2026-12-20"')]);
  });
  it("the date group names its month and exposes today separately from the chosen day", () => {
    const out = calendar({ selected: "2026-12-20" });
    expect(out).toContain('role="group" aria-label="Desember 2026"');
    expect(buttons(out).find((b) => b.includes('data-date="2026-12-29"'))).toContain('aria-current="date"');
  });
  it("arrows stop at the first and last available month, including across New Year", () => {
    const allowed = (viewY: number, viewM: number) => stops(calendar({ viewY, viewM, min: "2026-12-29", max: "2027-01-03" }))
      .flatMap((b) => b.match(/Bulan (?:sebelumnya|berikutnya)/g) ?? []);
    expect(allowed(2026, 12)).toEqual(["Bulan berikutnya"]);
    expect(allowed(2027, 1)).toEqual(["Bulan sebelumnya"]);
  });
});

describe("FormDatePicker / FormDateRangePicker / FormMonthPicker helpers", () => {
  it("parses valid calendar dates and rejects impossible calendar days", () => {
    expect(parseIsoDate("2024-02-29")).toEqual({ y: 2024, m: 2, d: 29 });
    expect(parseIsoDate("2026-02-29")).toBeNull();
    expect(parseIsoDate("2026-04-31")).toBeNull();
    expect(parseIsoDate("2026-13-01")).toBeNull();
    expect(parseIsoDate("not-a-date")).toBeNull();
    expect(parseIsoMonth("2026-11")).toEqual({ y: 2026, m: 11 });
    expect(parseIsoMonth("2026-13")).toBeNull();
  });

  it("formats dates and months in deterministic Indonesian labels", () => {
    expect(formatDateId("2026-11-01")).toBe("1 Nov 2026");
    expect(formatDateId("1995-08-17")).toBe("17 Agu 1995");
    expect(formatDateId("")).toBe("");
    expect(formatMonthId("2026-11")).toBe("November 2026");
    expect(formatMonthId("2026-08")).toBe("Agustus 2026");
  });

  it("parses ISO, Indonesian DD/MM/YYYY, and named Indonesian date strings", () => {
    expect(parseUserDateInput("2026-11-01")).toBe("2026-11-01");
    expect(parseUserDateInput("15/08/1992")).toBe("1992-08-15");
    expect(parseUserDateInput("01-11-2026")).toBe("2026-11-01");
    for (const typed of ["24122026", "24.12.2026", "24 12 2026"]) expect(parseUserDateInput(typed), typed).toBe("2026-12-24"); // no slash on a number pad (d-start)
    for (const wrong of ["31022026", "20261224", "2412202", "241220266"]) expect(parseUserDateInput(wrong), wrong).toBeNull();
    expect(parseUserDateInput("01 Nov 2026")).toBe("2026-11-01");
    expect(parseUserDateInput("17 Agustus 1995")).toBe("1995-08-17");
    expect(parseUserDateInput("   ")).toBe("");
    expect(parseUserDateInput("31/02/2026")).toBeNull();
  });

  it("parses ISO, MM/YYYY, and named Indonesian month strings", () => {
    expect(parseUserMonthInput("2026-11")).toBe("2026-11");
    expect(parseUserMonthInput("11/2026")).toBe("2026-11");
    expect(parseUserMonthInput("November 2026")).toBe("2026-11");
    expect(parseUserMonthInput("Agu 2026")).toBe("2026-08");
    expect(parseUserMonthInput("")).toBe("");
    expect(parseUserMonthInput("13/2026")).toBeNull();
  });

  it("shifts dates across leap years and year boundaries in pure UTC", () => {
    expect(shiftIsoDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftIsoDays("2024-03-01", -1)).toBe("2024-02-29");
    expect(shiftIsoDays("2026-01-01", -1)).toBe("2025-12-31");
  });

  it("builds accurate 1-click period presets including January -> December last month", () => {
    const nov = buildDateRangePresets("2026-11-30");
    expect(nov.find((p) => p.id === "today")).toMatchObject({ from: "2026-11-30", to: "2026-11-30" });
    expect(nov.find((p) => p.id === "7d")).toMatchObject({ from: "2026-11-24", to: "2026-11-30" });
    expect(nov.find((p) => p.id === "30d")).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(nov.find((p) => p.id === "this_month")).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(nov.find((p) => p.id === "last_month")).toMatchObject({ from: "2026-10-01", to: "2026-10-31" });
    expect(nov.find((p) => p.id === "ytd")).toMatchObject({ from: "2026-01-01", to: "2026-11-30" });

    const jan = buildDateRangePresets("2026-01-15");
    expect(jan.find((p) => p.id === "last_month")).toMatchObject({ from: "2025-12-01", to: "2025-12-31" });
  });

  it("parses and formats 24h WIB datetime-local and time values", () => {
    expect(parseIsoDateTime("2026-11-30T14:30")).toEqual({ date: "2026-11-30", time: "14:30" });
    expect(parseIsoDateTime("2026-11-30T14:30:45")).toEqual({ date: "2026-11-30", time: "14:30:45" });
    expect(parseIsoDateTime("2026-11-30T25:00")).toBeNull();
    expect(formatDateTimeId("2026-11-30T14:30")).toBe("30 Nov 2026, 14:30");
    expect(parseUserDateTimeInput("30 Nov 2026, 14:30")).toBe("2026-11-30T14:30");
    expect(parseUserDateTimeInput("30/11/2026 08:15:30")).toBe("2026-11-30T08:15:30");
    // The app prints times with a dot, so a copied time reads back.
    expect(parseUserDateTimeInput("23/12/2026 10.00")).toBe("2026-12-23T10:00");
    expect(parseUserDateTimeInput("23 Des 2026, 9.05")).toBe("2026-12-23T09:05");
    expect(parseUserDateTimeInput("23/12/2026 10.00.30")).toBe("2026-12-23T10:00:30");
    expect(parseUserDateTimeInput("23/12/2026 24.00")).toBeNull();
    expect(parseUserDateTimeInput("23/12/2026 10.0")).toBeNull();
    expect(parseUserDateTimeInput("31/02/2026 10.00")).toBeNull();
    expect(parseIsoTime("07:30")).toEqual({ hh: 7, mm: 30, ss: 0, hasSec: false });
    expect(parseIsoTime("24:00")).toBeNull();
    expect(parseIsoTime("24:00", { allowMidnightEnd: true })).toEqual({ hh: 24, mm: 0, ss: 0, hasSec: false });
    expect(parseUserTimeInput("9:05")).toBe("09:05");
    expect(parseUserTimeInput("23.59")).toBe("23:59");
    for (const [typed, time] of [["0900", "09:00"], ["930", "09:30"], ["9", "09:00"], ["20", "20:00"], ["2400", null], ["25", null], ["0975", null]]) expect(parseUserTimeInput(typed!), typed!).toBe(time); // d-start
    expect(parseUserTimeInput("24:00")).toBeNull();
    expect(parseUserTimeInput("24:00", { allowMidnightEnd: true })).toBe("24:00");
    expect(sanitizeTimeDraft("09:30abc")).toBe("09:30");
    expect(sanitizeTimeDraft("12:3456")).toBe("12:34");
  });
});
