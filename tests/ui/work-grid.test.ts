// DECIDED-q-ux UX-7: on a role's home a figure of zero is a word on one quiet line, never a card of its own; a figure that could not be read stays a card.
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type WorkCard, WorkGrid } from "../../src/app/(app)/ringkasan/peran/parts";

const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const card = (id: string, value: string, idle?: string, more: object = {}): WorkCard => ({ id, label: `Label ${id}`, value, href: `/${id}`, ...(idle ? { idle } : {}), ...more }) as WorkCard;
const grid = (cards: WorkCard[], none?: string) => html(h(WorkGrid, { label: "Pekerjaan", cards, ...(none ? { none } : {}) }));
const cards = (o: string) => o.match(/id="kpi-/g)?.length ?? 0;

describe("WorkGrid", () => {
  it("folds what is zero into one line that still leads there", () => {
    const o = grid([card("a", "3"), card("b", "0", "resep"), card("c", "0", "retur")]);
    expect(cards(o)).toBe(1);
    expect(o.match(/data-slot="idle-figures"/g)).toHaveLength(1);
    expect(o.replace(/<[^>]+>/g, "")).toContain("Tidak ada yang menunggu: resep, retur.");
    expect(o).toContain('href="/b"');
  });
  it("all zero: the line alone; none zero: no line", () => {
    const zero = grid([card("a", "0", "resep")], "Tidak ada bulan ini");
    expect(cards(zero)).toBe(0);
    expect(zero).toContain("Tidak ada bulan ini: ");
    expect(grid([card("a", "1"), card("b", "2")])).not.toContain("idle-figures");
  });
  it("a figure that could not be read stays a card with its reason, never folded as a zero", () => {
    const o = grid([{ id: "a", label: "Resep", unavailable: "Pembacaan belum tersedia" } as WorkCard, card("b", "0", "retur")]);
    expect(cards(o)).toBe(1);
    expect(o).toContain("Pembacaan belum tersedia");
  });
  it("draws any number of cards", () => {
    for (let n = 1; n <= 9; n++) expect(cards(grid(Array.from({ length: n }, (_, i) => card(`x${i}`, "1")))), `${n}`).toBe(n);
  });
});
