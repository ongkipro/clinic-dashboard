// The period field of a form (FormDateRangePicker typed): what it sends under which names, one day, an empty end, the limits, and what stands
// there after a refusal. The component is drawn without a browser: the hooks keep their values here between two drawings (as in forms-keep.test.ts).
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, first: true, phone: false }));
vi.mock("react", async (orig) => {
  const actual = await orig<typeof import("react")>();
  const slot = <T,>(make: () => T): [T, (next: T) => void] => {
    const i = h.at++;
    if (!(i in h.slots)) h.slots[i] = make();
    return [h.slots[i] as T, (next) => { h.slots[i] = next; }];
  };
  const mocked = {
    useState: (first: unknown) => {
      const [now, set] = slot(() => (typeof first === "function" ? (first as () => unknown)() : first));
      return [now, (next: unknown) => set(typeof next === "function" ? (next as (v: unknown) => unknown)(now) : next)];
    },
    useRef: (first: unknown) => slot(() => ({ current: first }))[0],
    useId: () => "id",
    useMemo: (make: () => unknown) => make(),
    useCallback: (f: unknown) => f,
    useEffectEvent: (f: (...a: unknown[]) => unknown) => {
      const box = slot(() => ({ f }))[0];
      box.f = f; // the last drawing's
      return (...a: unknown[]) => box.f(...a);
    },
    useEffect: (run: () => unknown) => { if (h.first) run(); },
    useSyncExternalStore: (_: unknown, __: unknown, server: () => unknown) => (h.phone ? true : server()),
  };
  return { ...actual, ...mocked, default: { ...actual, ...mocked } };
});

import { FormDateRangePicker, type FormDateRangePickerProps, formatPeriodId, parseUserRangeInput, pressDay } from "../../src/components/ui/form-date-range";
import { CalendarPanel, FormDatePicker } from "../../src/components/ui/form-date";
import { FormMonthPicker, MonthPanel } from "../../src/components/ui/form-month";
import { FormSegmented } from "../../src/components/ui/form-segmented";
import { FormSelect } from "../../src/components/ui/form-select";
import { FormTimePicker } from "../../src/components/ui/form-time";
import { CopyText } from "../../src/components/ui/copy-text";

type El = ReactElement<Record<string, unknown>>;
const all = (node: ReactNode): El[] => {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!isValidElement(node)) return [];
  return [node as El, ...all((node as El).props.children as ReactNode)];
};
type Handler = (e: Event) => void;
let form: { on: Record<string, Handler>; addEventListener: (n: string, f: Handler) => void; removeEventListener: () => void };
let onWindow: Record<string, Handler>;
let props: FormDateRangePickerProps;

function draw() {
  h.at = 0;
  const els = all(FormDateRangePicker(props));
  h.first = false; // effects run once
  return els;
}
const field = () => draw().find((e) => e.props["data-slot"] === "date-range-input")!;
const calendar = () => draw().find((e) => e.type === CalendarPanel)!;
const press = (iso: string) => (calendar().props.onSelectDate as (d: string) => void)(iso);
const open = () => (field().props.onClick as () => void)();
const type = (value: string) => { (field().props.onChange as (e: object) => void)({ target: { value } }); (field().props.onBlur as () => void)(); };
const sent = () => Object.fromEntries(draw().filter((e) => e.type === "input" && e.props.type === "hidden").map((e) => [e.props.name, e.props.value]));

beforeEach(() => {
  h.slots = []; h.at = 0; h.first = true; h.phone = false;
  onWindow = {};
  form = { on: {}, addEventListener(n, f) { this.on[n] = f; }, removeEventListener: () => {} };
  vi.stubGlobal("window", { addEventListener: (n: string, f: Handler) => { onWindow[n] = f; }, removeEventListener: () => {} });
  props = { typed: true, fromName: "valid_from", toName: "valid_until" };
});
afterEach(() => vi.unstubAllGlobals());

/** Draws once with the refs in place, so the listeners of the form are there. */
function mount() {
  h.first = false;
  draw();
  const ref = h.slots.filter((s): s is { current: unknown } => typeof s === "object" && s !== null && "current" in s && (s as { current: unknown }).current === null);
  for (const r of ref) r.current = { closest: () => form, focus: () => {}, isConnected: true };
  h.first = true;
  draw();
}
const submit = () => {
  const e = { preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() };
  form.on.submit(e as unknown as Event);
  return e.preventDefault.mock.calls.length > 0; // stopped
};

describe("the period field of a form", () => {
  it("sends the two days under the names of the form", () => {
    mount();
    expect(sent()).toEqual({ valid_from: "", valid_until: "" });
    open();
    press("2027-01-04");
    press("2027-01-09");
    expect(sent()).toEqual({ valid_from: "2027-01-04", valid_until: "2027-01-09" });
    expect(field().props.value).toBe("4 Jan 2027 – 9 Jan 2027");
  });
  it("one press is one day, and a second press before it turns the two round", () => {
    mount();
    open();
    press("2027-01-04");
    expect(sent()).toEqual({ valid_from: "2027-01-04", valid_until: "2027-01-04" });
    press("2027-01-02");
    expect(sent()).toEqual({ valid_from: "2027-01-02", valid_until: "2027-01-04" });
  });
  it("leaves the end empty where that means no end, and can take a given end away again", () => {
    props = { ...props, openEnd: true, required: true, defaultFrom: "2027-01-01", defaultTo: "2027-02-01" };
    mount();
    open();
    (draw().find((e) => e.type === "button" && e.props.children === "Tanpa tanggal akhir")!.props.onClick as () => void)();
    expect(sent()).toEqual({ valid_from: "2027-01-01", valid_until: "" });
    expect(field().props.value).toBe("mulai 1 Jan 2027");
    expect(submit()).toBe(false);
    open(); // the first day stands: the next press is the end
    press("2027-03-01");
    expect(sent()).toEqual({ valid_from: "2027-01-01", valid_until: "2027-03-01" });
  });
  it("keeps to min and max, and to the earliest end only for the end", () => {
    props = { ...props, min: "2027-01-01", max: "2027-12-31", minEnd: "2027-06-01" };
    mount();
    open();
    expect([calendar().props.min, calendar().props.max]).toEqual(["2027-01-01", "2027-12-31"]);
    press("2027-02-01");
    expect([calendar().props.min, calendar().props.max]).toEqual(["2027-06-01", "2027-12-31"]);
  });
  it("stops the send while a required end is missing or the text cannot be read, and says so", () => {
    props = { ...props, required: true, defaultFrom: "2027-01-01" };
    mount();
    expect(submit()).toBe(true);
    expect(field().props["aria-invalid"]).toBe(true);
    type("1/1/2027 sampai 5/13/2027");
    expect(submit()).toBe(true);
    expect(sent()).toEqual({ valid_from: "2027-01-01", valid_until: "" });
    type("1/1/2027 sampai 5/1/2027");
    expect(submit()).toBe(false);
    expect(sent()).toEqual({ valid_from: "2027-01-01", valid_until: "2027-01-05" });
  });
  it("shows what was sent after a refusal, and the first values after a success", () => {
    mount();
    open();
    press("2027-01-04");
    press("2027-01-09");
    // React resets the form after every action, in the commit that carries the new defaults: a refusal gives the sent days back
    props = { ...props, defaultFrom: "2027-01-04", defaultTo: "2027-01-09" };
    draw();
    onWindow.reset({ target: form, defaultPrevented: false } as unknown as Event);
    expect(sent()).toEqual({ valid_from: "2027-01-04", valid_until: "2027-01-09" });
    props = { ...props, defaultFrom: "", defaultTo: "" };
    draw();
    onWindow.reset({ target: form, defaultPrevented: false } as unknown as Event);
    expect(sent()).toEqual({ valid_from: "", valid_until: "" });
  });
  it("offers no look-back presets in a form, and keeps them in a filter", () => {
    const presets = () => draw().filter((e) => e.props["data-preset"]).length;
    mount();
    expect(presets()).toBe(0);
    h.slots = [];
    props = {};
    expect(presets()).toBeGreaterThan(0);
  });
});

describe("the text of a period", () => {
  it("reads what people type, and keeps the order as typed", () => {
    const [a, b] = ["2026-12-01", "2026-12-05"];
    for (const s of ["1/12/2026 sampai 5/12/2026", "1/12/2026-5/12/2026", "01-12-2026 - 05-12-2026", "1 Des 2026 s.d. 5 Desember 2026", "1/12/2026 s/d 5/12/2026", "dari 1/12/2026 sampai 5/12/2026", `${a} sampai ${b}`])
      expect(parseUserRangeInput(s), s).toEqual({ from: a, to: b });
    expect(parseUserRangeInput("1/12/2026")).toEqual({ from: a, to: a });
    expect(parseUserRangeInput("5/12/2026 sampai 1/12/2026")).toEqual({ from: b, to: a });
    expect(parseUserRangeInput("")).toEqual({ from: "", to: "" });
    for (const s of ["besok", "1/12/2026 sampai", "31/2/2027 sampai 5/3/2027", "1/12/2026 5/12/2026"]) expect(parseUserRangeInput(s), s).toBeNull();
  });
  it("reads back everything it shows", () => {
    for (const openEnd of [true, false])
      for (const p of [{ from: "", to: "" }, { from: "2026-12-01", to: "" }, { from: "", to: "2026-12-05" }, { from: "2026-12-01", to: "2026-12-01" }, { from: "2026-12-01", to: "2027-01-05" }])
        expect(parseUserRangeInput(formatPeriodId(p, openEnd)), formatPeriodId(p, openEnd)).toEqual(p);
  });
  it("a first press without an end yet starts anew", () => {
    expect(pressDay({ from: "2026-12-01", to: "2026-12-05" }, false, "2026-12-10", true)).toEqual({ from: "2026-12-10", to: "", done: false });
  });
});

it("an unreadable date outside the booking form stops its old slot being sent, until corrected", () => {
  vi.stubGlobal("document", { forms: { namedItem: (id: string) => id === "booking" ? form : null } });
  const input = () => {
    h.at = 0;
    return all(FormDatePicker({ value: "2027-01-01", validateWith: "booking" })).find((e) => e.props["data-slot"] === "date-input")!.props;
  };
  h.first = false;
  const focus = vi.fn();
  (input().ref as { current: object }).current = { closest: () => null, focus };
  h.first = true;
  input();
  h.first = false;
  const write = (value: string) => {
    (input().onChange as (e: object) => void)({ target: { value } });
    input();
  };
  write("31/2/2027");
  expect(form.on.submit && submit()).toBe(true);
  expect(focus).toHaveBeenCalled();
  expect(input()["aria-invalid"]).toBe(true);
  write("1/1/2027");
  expect(submit()).toBe(false);
});

it.each([true, false])("a required choice describes the error before the existing hint (search: %s)", (searchable) => {
  const view = () => {
    h.at = 0;
    return all(FormSelect({ searchable, required: true, "aria-describedby": "hint", placeholder: "Pilih", options: [{ value: "x", label: "X" }] }));
  };
  h.first = false;
  const trigger = () => view().find((el) => el.props["aria-required"])!.props;
  (trigger().ref as { current: object }).current = { closest: () => Object.assign(form, { ownerDocument: { addEventListener() {} } }), focus() {} };
  h.first = true;
  view();
  h.first = false;
  expect(submit()).toBe(true);
  const error = view().find((el) => el.props.role === "alert")!;
  expect(error.props.id).toBeTruthy();
  expect(trigger()["aria-describedby"]).toBe(`${error.props.id} hint`);
  onWindow.reset({ target: form, defaultPrevented: false } as unknown as Event);
  expect(trigger()["aria-describedby"]).toBe("hint");
});

it("a required segmented choice describes its error before the existing hint and clears on reset", () => {
  const view = () => {
    h.at = 0;
    return all(FormSegmented({ allowEmpty: true, required: true, "aria-describedby": "hint", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] }));
  };
  h.first = false;
  const group = () => view().find((el) => el.props["data-slot"] === "form-segmented")!.props;
  (group().ref as { current: object }).current = { closest: () => form, querySelector: () => ({ focus() {} }) };
  h.first = true;
  view();
  h.first = false;
  expect(submit()).toBe(true);
  const error = view().find((el) => el.props.role === "alert")!;
  expect(error.props.id).toBeTruthy();
  expect(group()["aria-describedby"]).toBe(`${error.props.id} hint`);
  onWindow.reset({ target: form, defaultPrevented: false } as unknown as Event);
  expect(group()["aria-describedby"]).toBe("hint");
});

it("month picker stops year arrows at bounds, announces year changes, roves Tab focus, and fixes 44px touch arrows", () => {
  h.phone = true;
  const drawMonth = (extra?: Partial<Parameters<typeof FormMonthPicker>[0]>) => {
    h.at = 0;
    // the months are a component of their own (Jadwal opens the same one): drawn here with what the field gives it
    const panel = all(FormMonthPicker({ min: "2027-01", max: "2027-12", defaultValue: "2027-06", ...extra })).find((e) => e.type === MonthPanel)!;
    return all(MonthPanel(panel.props as Parameters<typeof MonthPanel>[0]));
  };
  const els = drawMonth();
  const prev = els.find((e) => e.props["aria-label"] === "Tahun sebelumnya")!;
  const next = els.find((e) => e.props["aria-label"] === "Tahun berikutnya")!;
  // off, but still in reach: an arrow that disables itself under the keyboard drops the focus out of the picker
  for (const arrow of [prev, next]) {
    expect([arrow.props["aria-disabled"], arrow.props.disabled]).toEqual([true, undefined]);
    (arrow.props.onClick as () => void)();
  }
  expect(drawMonth().some((e) => e.props["aria-live"] === "polite" && e.props.children === 2027)).toBe(true);
  expect(String(prev.props.className)).toContain("size-[44px]");
  expect(String(prev.props.className)).not.toContain("size-11");
  const live = els.find((e) => e.props["aria-live"] === "polite" && e.props.children === 2027);
  expect(live?.props["aria-atomic"]).toBe("true");
  const group = els.find((e) => e.props.role === "group" && e.props["aria-label"] === "Bulan 2027");
  expect(group).toBeTruthy();
  const monthStops = all(group!.props.children as ReactNode).filter((e) => e.props["data-month"] && e.props.tabIndex === 0);
  expect(monthStops.map((e) => e.props["data-month"])).toEqual(["2027-06"]);
});

it("a calendar arrow at its end turns off without leaving the keyboard's reach, and a press on it goes nowhere", () => {
  const onViewChange = vi.fn();
  const arrow = (name: string, viewM: number) => {
    h.at = 0; h.slots = [];
    return all(CalendarPanel({ viewY: 2026, viewM, todayIso: "2026-12-29", min: "2026-11-05", max: "2026-12-29", onViewChange, onSelectDate() {} })).find((e) => e.props["aria-label"] === name)!.props;
  };
  for (const [name, m] of [["Bulan sebelumnya", 11], ["Bulan berikutnya", 12]] as const) {
    expect([arrow(name, m)["aria-disabled"], arrow(name, m).disabled]).toEqual([true, undefined]);
    (arrow(name, m).onClick as () => void)();
  }
  expect(onViewChange).not.toHaveBeenCalled();
  (arrow("Bulan sebelumnya", 12).onClick as () => void)();
  expect(onViewChange).toHaveBeenCalledWith(2026, 11);
});

it("time picker sheet footer actions keep 44px touch targets on phones", () => {
  h.phone = true;
  h.at = 0;
  const els = all(FormTimePicker({ defaultValue: "09:00" }));
  const panelEl = els.find((e) => typeof e.type === "function" && e.props.touchLarge === true)!;
  const panel = all((panelEl.type as (p: Record<string, unknown>) => ReactNode)(panelEl.props));
  for (const label of ["Sekarang", "Hapus", "Selesai"]) {
    const btn = panel.find((e) => e.type === "button" && e.props.children === label)!;
    expect(String(btn.props.className), label).toContain("min-h-[44px]");
    expect(String(btn.props.className), label).not.toContain("min-h-8");
  }
});

it("CopyText keeps an accessible button name while Tersalin is shown", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const drawCopy = () => {
      h.at = 0;
      return all(CopyText({ text: "8779611150001393", name: "Nomor VA", label: "Salin Nomor" }));
    };
    const btn = drawCopy().find((e) => typeof e.props.onClick === "function")!;
    await (btn.props.onClick as () => Promise<void>)();
    const doneEls = drawCopy();
    const copied = doneEls.find((e) => e.type === "span" && e.props.children === "Tersalin")!;
    expect(copied.props["aria-hidden"]).toBeUndefined();
    const hiddenLabel = doneEls.find((e) => e.type === "span" && String(e.props.className ?? "").includes("invisible"))!;
    expect(all(hiddenLabel.props.children as ReactNode).some((e) => String(e.props.className ?? "").includes("sr-only"))).toBe(false);
    expect(doneEls.some((e) => e.type === "span" && e.props.className === "sr-only" && e.props.children === " Nomor VA")).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
