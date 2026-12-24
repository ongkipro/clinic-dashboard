// UI-3: status is colour + symbol + Indonesian word, never colour alone. A long badge (an
// allergy list, a blocker sentence) wraps inside its pill instead of pushing the page sideways
// (DESIGN.md: 200 % text without horizontal overflow). A short label stays on one line at normal text size: it does
// not shrink in a row, and in a table cell the column gives it room. At 200 % it may take at most 260 px of a row. The radius is a full round on one line (22 px high) and stays a box corner when the text wraps.
import { cn } from "cn";
import { Circle, CircleCheck, Clock, Lock, OctagonAlert, PencilLine, TriangleAlert } from "lucide-react";

const TONES = {
  success: { className: "border-success/20 bg-success-soft text-success", Icon: CircleCheck },
  warning: { className: "border-warning/25 bg-warning-soft text-warning", Icon: Clock },
  danger: { className: "border-destructive/20 bg-danger-soft text-destructive", Icon: OctagonAlert },
  locked: { className: "border-locked/20 bg-locked-soft text-locked", Icon: Lock },
  neutral: { className: "border-border bg-neutral-soft text-neutral", Icon: Circle },
  // Something a person is still writing: the pencil says it can be edited, so nothing else uses it.
  draft: { className: "border-border bg-neutral-soft text-neutral", Icon: PencilLine },
  blocked: { className: "border-destructive/20 bg-danger-soft text-destructive", Icon: TriangleAlert },
} as const;

const SHORT = 28; // characters; about 190 px at 12 px text

export type StatusTone = keyof typeof TONES;

export function StatusBadge({ tone, children, className }: { tone: StatusTone; children: string; className?: string }) {
  const { className: toneClass, Icon } = TONES[tone];
  return (
    <span
      data-slot="status-badge"
      data-tone={tone}
      className={cn(
        "inline-flex w-fit max-w-full items-start gap-1 rounded-[min(0.6875rem,12px)] border py-0.5 pr-2 pl-1.5 text-left text-xs font-medium leading-4 break-words",
        children.length <= SHORT && "max-w-[min(100%,16.25rem)] shrink-0 [td_&]:max-w-full [td_&]:whitespace-nowrap",
        toneClass,
        className,
      )}
    >
      <Icon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
      <span className="min-w-0">{children}</span>
    </span>
  );
}
