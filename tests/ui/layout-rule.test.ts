// HYG-AUDIT-60 review Major 1: the WCAG 2.5.8 inline exception of the shared target rule (tests/ui/support/layout.ts)
// covers only a link inside running text; breadcrumbs, link lists and standalone links stay targets.
import { describe, expect, it } from "vitest";
import { brokenWords, sentenceLink } from "./support/layout.ts";

describe("sentenceLink (WCAG 2.5.8 inline exception)", () => {
  it("exempts an inline link inside a sentence (keuangan/biaya: '… lihat Jurnal & Buku Besar untuk rinciannya.')", () => {
    expect(sentenceLink("inline", false, "Biaya yang sudah dicatat bisa dilihat di  untuk rinciannya.")).toBe(true);
  });
  it("judges a breadcrumb link (inside <nav>) as a target, however long the current page name", () => {
    expect(sentenceLink("inline", true, " / ")).toBe(false);
    expect(sentenceLink("inline", true, "Perawatan wajah dengan nama yang sangat panjang sekali")).toBe(false);
  });
  it("judges a link list item as a target: the sibling <span> text is not the parent's own text", () => {
    // <li><a>Audit Internal</a><span> — rincian perubahan data klinik</span></li>: own text is empty
    expect(sentenceLink("inline", false, "")).toBe(false);
  });
  it("judges a standalone link (only separators or whitespace beside it) as a target", () => {
    expect(sentenceLink("inline", false, "  \n  ·  ")).toBe(false);
  });
  it("judges a link laid out as a box (inline-flex, block, flex item) as a target even inside a sentence", () => {
    expect(sentenceLink("inline-flex", false, "Biaya yang sudah dicatat bisa dilihat di  untuk rinciannya.")).toBe(false);
    expect(sentenceLink("block", false, "Biaya yang sudah dicatat bisa dilihat di  untuk rinciannya.")).toBe(false);
  });
});

describe("brokenWords (a word or an amount over two lines, nav-sweep at 1180)", () => {
  it("names the one that continues on the next line, not one that only stands lower or has a small raised part", () => {
    expect(brokenWords([{ word: "Rp73.846", tops: [120, 140] }, { word: "Pendampingan", tops: [120] }, { word: "ditandatangani", tops: [140, 141.5] }])).toEqual(["Rp73.846"]);
  });
});
