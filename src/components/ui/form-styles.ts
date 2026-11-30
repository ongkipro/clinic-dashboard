// Shared Hybrid shadcn/ui Admin form & surface class primitives (DESIGN.md, UI-1, UI-4).
// Uses CSS custom properties (--target, --control-text) so controls hit 36 px / 14 px on
// desktop, >= 44 px / 16 px on mobile, reflow cleanly at 200% zoom, and stay valid inside
// WCAG 1.4.10 container-query-only zones (zero viewport breakpoint prefixes).

export const FIELD_INPUT =
  "min-h-[var(--target)] w-full min-w-0 rounded-lg border border-input bg-background px-3 py-1.5 text-[length:var(--control-text)] leading-5 text-foreground shadow-xs outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 aria-invalid:border-destructive";

export const FIELD_INPUT_CLINICAL =
  "min-h-[var(--target-clinical)] w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-[length:var(--control-text)] leading-5 text-foreground shadow-xs outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 aria-invalid:border-destructive";

export const FIELD_TEXTAREA =
  "min-h-[5.5rem] w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-[length:var(--control-text)] leading-5 text-foreground shadow-xs outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 aria-invalid:border-destructive";

export const FIELD_LABEL = "text-sm font-medium text-foreground";
export const FIELD_HINT = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
export const SURFACE_CARD = "rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
export const SURFACE_PANEL = "rounded-[var(--radius-group)] border border-border bg-card shadow-xs";
export const SECTION_H2 = "m-0 text-base font-semibold text-foreground";
export const SUB_H2 = "m-0 text-sm font-semibold text-foreground";
