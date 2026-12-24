// Shared Hybrid shadcn/ui Admin form & surface class primitives (DESIGN.md, UI-1, UI-4).
// Uses CSS custom properties (--target, --control-text) so controls hit 36 px / 14 px on
// desktop, >= 44 px / 16 px on mobile, reflow cleanly at 200% zoom, and stay valid inside
// WCAG 1.4.10 container-query-only zones (zero viewport breakpoint prefixes).

export const FIELD_INPUT =
  "min-h-[var(--target)] w-full min-w-0 rounded-md border border-input bg-background px-3 py-1.5 text-[length:var(--control-text)] leading-5 text-foreground shadow-xs outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none aria-invalid:border-destructive";

export const FIELD_INPUT_CLINICAL =
  "min-h-[var(--target-clinical)] w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-[length:var(--control-text)] leading-5 text-foreground shadow-xs outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none aria-invalid:border-destructive";

export const FIELD_TEXTAREA =
  "min-h-[5.5rem] w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-[length:var(--control-text)] leading-5 text-foreground shadow-xs outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none aria-invalid:border-destructive";

export const FIELD_LABEL = "text-sm font-medium text-foreground";
export const FIELD_HINT = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
/** What is wrong with a field, with a TriangleAlert at its left: the size and line of FIELD_HINT, whose place it takes. */
export const FIELD_ERROR = "relative m-0 pl-5 text-xs font-medium text-destructive [overflow-wrap:anywhere]";
export const SURFACE_CARD = "rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6";
export const SURFACE_PANEL = "rounded-[var(--radius-group)] border border-border bg-card";
export const SECTION_H2 = "m-0 text-base font-semibold text-foreground";
export const SUB_H2 = "m-0 text-sm font-semibold text-foreground";
