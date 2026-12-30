// Debt list search & conditional collector column (rows 7–8, no database):
// - No collector anywhere: "Yang menagih" column disappears and "Belum ada" never appears.
// - At least one collector: the column stands, rows without one read "Tidak ada" (DataTable's spoken form of "-").
// - Inside ListPage: passing `list={{ label, count }}` preserves data-slot="list-card" and "Menampilkan N piutang".
// - Auditor (masked names): no search input.
// - filterReceivables matches patient name and MRN substring, returns [] on no match.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/piutang", useSearchParams: () => new URLSearchParams() }));

import { ListPage } from "../../src/components/templates/templates";
import { filterReceivables, type ReceivableItem, ReceivableList } from "../../src/app/(app)/piutang/receivable-list";

const row = (over: Partial<ReceivableItem> = {}): ReceivableItem => ({
  id: "00000000-0000-4000-8000-000000000001",
  branch_id: "00000000-0000-4000-8000-0000000000b1",
  visit_id: "00000000-0000-4000-8000-0000000000v1",
  patient: { id: "00000000-0000-4000-8000-0000000000p1", name: "Sinta Dewi", mrn: "RM-100234" },
  amount: 500_000,
  collected: 100_000,
  written_off: 0,
  open: 400_000,
  state: "open",
  age_days: 12,
  bucket: "0-30",
  created_at: "2026-12-10T03:00:00Z",
  created_by: null,
  billed_on: "2026-12-10",
  collector: null,
  lines: [],
  write_off_pending: false,
  made: "10 Des 2026",
  ...over,
});

const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("ReceivableList (rows 7–8)", () => {
  it("hides Yang menagih and never prints Belum ada when no row has a collector", () => {
    const out = renderToStaticMarkup(h(ReceivableList, {
      list: { label: "Piutang belum lunas", count: 2 },
      rows: [row(), row({ id: "00000000-0000-4000-8000-000000000002", patient: { id: "p2", name: "Rina Putri", mrn: "RM-200999" } })],
      settled: false,
      writer: true,
      searchable: true,
    }));
    const t = text(out);
    expect(t).not.toContain("Yang menagih");
    expect(t).not.toContain("Belum ada");
    expect(t).not.toContain("Penagih");
    expect(out).toContain('role="search"');
    expect(out).toContain('placeholder="Nama atau No. RM"');
  });

  it("shows Yang menagih when at least one row has a collector and renders Tidak ada for rows without one", () => {
    const out = renderToStaticMarkup(h(ReceivableList, {
      list: { label: "Piutang belum lunas", count: 2 },
      rows: [
        row({ collector: "Rina Kasir (FO)" }),
        row({ id: "00000000-0000-4000-8000-000000000002", patient: { id: "p2", name: "Budi Santoso", mrn: "RM-200999" }, collector: null }),
      ],
      settled: false,
      writer: true,
      searchable: true,
    }));
    const t = text(out);
    expect(t).toContain("Yang menagih");
    expect(t).toContain("Rina Kasir");
    expect(t).toContain("Tidak ada");
    expect(t).not.toContain("Belum ada");
  });

  it("preserves ListPage's list-card and Menampilkan N piutang count via the list prop", () => {
    const rows = [
      row(),
      row({ id: "00000000-0000-4000-8000-000000000002", patient: { id: "p2", name: "Rina Putri", mrn: "RM-200999" } }),
    ];
    const out = renderToStaticMarkup(h(ListPage, {
      pane: true,
      noun: "piutang",
      as: "section",
      title: "Piutang & Refund",
      state: { kind: "rows" },
      children: h(ReceivableList, {
        list: { label: "Piutang belum lunas", count: rows.length },
        rows,
        settled: false,
        writer: true,
        searchable: true,
      }),
    }));
    expect(out).toContain('data-slot="list-card"');
    expect(text(out)).toContain("Menampilkan 2 piutang");
    expect(text(out)).toContain("Piutang belum lunas");
  });

  it("hides the search field for auditor (searchable=false)", () => {
    const out = renderToStaticMarkup(h(ReceivableList, {
      list: { label: "Piutang belum lunas", count: 1 },
      rows: [row({ patient: { id: "p1", name: null, mrn: "***234" } })],
      settled: false,
      writer: false,
      searchable: false,
    }));
    expect(out).not.toContain('role="search"');
    expect(out).not.toContain("Cari nama atau No. RM");
  });

  it("filterReceivables matches by patient name, part of MRN, and returns empty on no match", () => {
    const sinta = row({ id: "r1", patient: { id: "p1", name: "Sinta Dewi", mrn: "RM-100234" } });
    const budi = row({ id: "r2", patient: { id: "p2", name: "Budi Santoso", mrn: "RM-998877" } });
    const rows = [sinta, budi];
    expect(filterReceivables(rows, "")).toEqual(rows);
    expect(filterReceivables(rows, "sinta").map((r) => r.id)).toEqual(["r1"]);
    expect(filterReceivables(rows, "9988").map((r) => r.id)).toEqual(["r2"]);
    expect(filterReceivables(rows, "dewi 234").map((r) => r.id)).toEqual(["r1"]);
    expect(filterReceivables(rows, "tidak-ada")).toEqual([]);
  });
});
