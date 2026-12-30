import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
      box.f = f;
      return (...a: unknown[]) => box.f(...a);
    },
    useEffect: (run: () => unknown) => { if (h.first) run(); },
    useSyncExternalStore: (_: unknown, __: unknown, server: () => unknown) => (h.phone ? true : server()),
  };
  return { ...actual, ...mocked, default: { ...actual, ...mocked } };
});

import { FormDatePicker } from "../../src/components/ui/form-date";
import { FormDateRangePicker } from "../../src/components/ui/form-date-range";
import { FormMonthPicker } from "../../src/components/ui/form-month";
import { FormDateTimePicker, FormTimePicker, parseUserTimeInput } from "../../src/components/ui/form-time";

type El = ReactElement<Record<string, unknown>>;
const all = (node: ReactNode): El[] => {
  if (Array.isArray(node)) return node.flatMap(all);
  if (!isValidElement(node)) return [];
  return [node as El, ...all((node as El).props.children as ReactNode)];
};

const reset = (phone: boolean) => {
  h.slots = [];
  h.at = 0;
  h.first = true;
  h.phone = phone;
};

beforeEach(() => reset(false));

describe("date, month, period, datetime, and time fields suppress on-screen keyboard", () => {
  it.each([false, true])("all five inputs use inputMode='none' when phone=%s", (phone) => {
    const cases: [string, () => ReactNode, string][] = [
      ["FormDatePicker", () => FormDatePicker({ defaultValue: "2026-12-30" }), "date-input"],
      ["FormDateRangePicker", () => FormDateRangePicker({ typed: true, defaultFrom: "2026-12-01", defaultTo: "2026-12-30" }), "date-range-input"],
      ["FormMonthPicker", () => FormMonthPicker({ defaultValue: "2026-12" }), "month-input"],
      ["FormDateTimePicker", () => FormDateTimePicker({ defaultValue: "2026-12-30T10:30" }), "datetime-input"],
      ["FormTimePicker", () => FormTimePicker({ defaultValue: "10:30" }), "time-input"],
    ];
    for (const [label, render, slotName] of cases) {
      reset(phone);
      const input = all(render()).find((e) => e.props["data-slot"] === slotName);
      expect(input, label).toBeDefined();
      expect(input!.props.inputMode, label).toBe("none");
    }
  });
});

describe("FormTimePicker displays dot notation while submitting colon ISO time", () => {
  it("shows 10.30 and placeholder 09.00 while submitting 10:30 and formatting panel head and 24.00", () => {
    reset(false);
    const els = all(FormTimePicker({ name: "mulai", defaultValue: "10:30", allowMidnightEnd: true }));
    const visible = els.find((e) => e.props["data-slot"] === "time-input")!;
    const hidden = els.find((e) => e.type === "input" && e.props.type === "hidden" && e.props.name === "mulai")!;
    expect(visible.props.value).toBe("10.30");
    expect(visible.props.placeholder).toBe("09.00");
    expect(visible.props["data-iso"]).toBe("10:30");
    expect(hidden.props.value).toBe("10:30");

    const panelEl = els.find((e) => typeof e.type === "function" && e.props.allowMidnightEnd === true)!;
    const panel = all((panelEl.type as (p: Record<string, unknown>) => ReactNode)(panelEl.props));
    expect(panel.some((e) => e.props.children === "10.30")).toBe(true);
    expect(panel.some((e) => e.type === "button" && e.props.children === "24.00")).toBe(true);

    reset(false);
    const emptyEls = all(FormTimePicker({ name: "mulai" }));
    const emptyPanelEl = emptyEls.find((e) => typeof e.type === "function" && e.props.hasValue === false)!;
    const emptyPanel = all((emptyPanelEl.type as (p: Record<string, unknown>) => ReactNode)(emptyPanelEl.props));
    expect(emptyPanel.some((e) => e.props.children === "--.--")).toBe(true);
  });

  it.each([["09.00", "09:00", "09.00"], ["09:00", "09:00", "09.00"], ["0900", "09:00", "09.00"], ["24.00", "24:00", "24.00"], ["24:00", "24:00", "24.00"], ["2400", "24:00", "24.00"]])("typed %s submits %s", (typed, iso, shown) => {
    const draw = () => { h.at = 0; const els = all(FormTimePicker({ name: "selesai", allowMidnightEnd: true })); h.first = false; return els; };
    const input = () => draw().find((e) => e.props["data-slot"] === "time-input")!.props;
    (input().onChange as (e: object) => void)({ target: { value: typed } });
    (input().onBlur as () => void)();
    expect([input()["aria-invalid"], input().value]).toEqual([undefined, shown]);
    expect(draw().find((e) => e.props.type === "hidden" && e.props.name === "selesai")!.props.value).toBe(iso);
  });

  it("typed '9.5' is rejected as invalid while '0930' commits 09:30 and displays 09.30", () => {
    expect(parseUserTimeInput("9.5")).toBeNull();
    expect(parseUserTimeInput("0930")).toBe("09:30");

    reset(false);
    const draw = () => {
      h.at = 0;
      const els = all(FormTimePicker({ name: "mulai" }));
      h.first = false;
      return els;
    };
    const input = () => draw().find((e) => e.props["data-slot"] === "time-input")!;
    const hidden = () => draw().find((e) => e.type === "input" && e.props.type === "hidden" && e.props.name === "mulai")!;

    (input().props.onChange as (e: object) => void)({ target: { value: "9.5" } });
    (input().props.onBlur as () => void)();
    expect(input().props["aria-invalid"]).toBe(true);
    expect(hidden().props.value).toBe("");

    (input().props.onChange as (e: object) => void)({ target: { value: "0930" } });
    (input().props.onBlur as () => void)();
    expect(input().props["aria-invalid"]).toBeUndefined();
    expect(input().props.value).toBe("09.30");
    expect(hidden().props.value).toBe("09:30");
  });
});
