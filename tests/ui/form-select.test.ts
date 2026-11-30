import * as React from "react";
import { describe, expect, it } from "vitest";
import {
  decodeSelectValue,
  encodeSelectValue,
  parseFormSelectOptions,
} from "../../src/components/ui/form-select";

describe("FormSelect option parser & sentinel encoding", () => {
  it("round-trips empty string through sentinel without emitting empty Radix item value", () => {
    const encoded = encodeSelectValue("");
    expect(encoded).not.toBe("");
    expect(decodeSelectValue(encoded)).toBe("");
    expect(decodeSelectValue(encodeSelectValue("branch-1"))).toBe("branch-1");
  });

  it("extracts disabled empty option as placeholder and keeps non-disabled empty option selectable", () => {
    const withPlaceholder = parseFormSelectOptions(
      undefined,
      React.createElement(
        React.Fragment,
        null,
        React.createElement("option", { value: "", disabled: true }, "Pilih pemasok"),
        React.createElement("option", { value: "s1" }, "CV Medika Jaya"),
      ),
    );
    expect(withPlaceholder.placeholder).toBe("Pilih pemasok");
    expect(withPlaceholder.items).toEqual([
      { value: "s1", label: "CV Medika Jaya", disabled: false, group: undefined },
    ]);

    const withAllOption = parseFormSelectOptions(
      undefined,
      [
        React.createElement("option", { key: "all", value: "" }, "Semua cabang"),
        React.createElement("option", { key: "b1", value: "b1" }, "Cabang Kemang"),
      ],
    );
    expect(withAllOption.placeholder).toBeUndefined();
    expect(withAllOption.items).toHaveLength(2);
    expect(withAllOption.items[0]).toMatchObject({ value: "", label: "Semua cabang", disabled: false });
  });

  it("flattens nested text children and preserves optgroup labels", () => {
    const parsed = parseFormSelectOptions(
      undefined,
      React.createElement(
        "optgroup",
        { label: "Produk" },
        React.createElement("option", { value: "p1" }, ["SPF-50", " — ", "Tabir Surya"]),
      ),
    );
    expect(parsed.items).toEqual([
      { value: "p1", label: "SPF-50 — Tabir Surya", disabled: false, group: "Produk" },
    ]);
  });

  it("supports explicit typed options with hints and disabled empty placeholder", () => {
    const parsed = parseFormSelectOptions(
      [
        { value: "", label: "Pilih produk…", disabled: true },
        { value: "p1", label: "Serum Vitamin C", hint: "Rp333.000", keywords: "vit c" },
      ],
      undefined,
    );
    expect(parsed.placeholder).toBe("Pilih produk…");
    expect(parsed.items).toEqual([
      { value: "p1", label: "Serum Vitamin C", hint: "Rp333.000", keywords: "vit c" },
    ]);
  });
});
