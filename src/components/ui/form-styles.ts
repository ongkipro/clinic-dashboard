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
/** A refusal of a form, with an OctagonAlert at its left (form-notice.tsx, refusal-alert.tsx). */
export const NOTICE_PANEL = "m-0 flex min-w-0 items-start gap-2 rounded-lg border px-3 py-2 text-sm font-medium";
export const NOTICE_REFUSED = `${NOTICE_PANEL} border-destructive/30 bg-danger-soft text-destructive`;
export const NOTICE_DONE = `${NOTICE_PANEL} border-success/25 bg-success-soft text-success`;
export const NOTICE_WARNING = `${NOTICE_PANEL} border-warning/25 bg-warning-soft text-warning`;
export const NOTICE_SAFETY = `${NOTICE_PANEL} border-warning/60 bg-warning-soft text-foreground`;
export const NOTICE_NOTE = `${NOTICE_PANEL} border-warning/25 bg-warning-soft/40 font-normal text-foreground`;
export const SURFACE_CARD = "rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:p-6";
export const SURFACE_PANEL = "rounded-[var(--radius-group)] border border-border bg-card";
export const SECTION_H2 = "m-0 text-base font-semibold text-foreground";
