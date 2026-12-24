// Chart series, shared by the server card, the reading above the plot and the plot. The colour is the figure's own subject (DESIGN.md
// Subjects), so a figure wears one colour in its card, its line, its table head and its quick detail; an earlier period of the same figure
// is grey. Two series always differ by colour AND by stroke.
export type ChartSeries = { key: string; label: string; color: 1 | 2 | 3 | 4 | "earlier"; dashed?: boolean };
export const SERIES_COLOR = { 1: "var(--chart-1)", 2: "var(--chart-2)", 3: "var(--chart-3)", 4: "var(--chart-4)", earlier: "var(--support-mark)" } as const;
