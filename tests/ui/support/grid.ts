// The arrangement of a home as its markup states it: one list of twelfths (t2 to t6) per cell of DashboardGrid (components/dashboard/page.tsx).
export const spansOf = (html: string): number[][] => [...html.matchAll(/data-slot="dashboard-cell" data-span="([\d ]+)"/g)].map((m) => m[1].split(" ").map(Number));

// The rows a list of spans makes on the step `tier` (0 = t2 … 4 = t6), as the browser places them: a cell that does not fit starts a new row.
export function rowsOf(spans: number[][], tier: number): number[] {
  const rows: number[] = [];
  for (const s of spans) {
    if (rows.length > 0 && rows[rows.length - 1] + s[tier] <= 12) rows[rows.length - 1] += s[tier];
    else rows.push(s[tier]);
  }
  return rows;
}
