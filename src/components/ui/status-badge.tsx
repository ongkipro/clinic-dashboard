// UI-3: status is colour + symbol + Indonesian word, never colour alone. A long badge (an
// allergy list, a blocker sentence) wraps inside its pill instead of pushing the page sideways
// (DESIGN.md: 200 % text without horizontal overflow); a short one renders on one line as before.
import { cn } from "cn";
import { CircleCheck, Clock, Lock, OctagonAlert, PencilLine, TriangleAlert } from "lucide-react";

const TONES = {
  success: { className: "border-success/20 bg-success-soft text-success", Icon: CircleCheck },
  warning: { className: "border-warning/20 bg-warning-soft text-warning", Icon: Clock },
  danger: { className: "border-destructive/20 bg-danger-soft text-destructive", Icon: OctagonAlert },
  locked: { className: "border-locked/20 bg-locked-soft text-locked", Icon: Lock },
  neutral: { className: "border-border bg-neutral-soft text-neutral", Icon: PencilLine },
  blocked: { className: "border-destructive/20 bg-danger-soft text-destructive", Icon: TriangleAlert },
} as const;

export type StatusTone = keyof typeof TONES;

export function StatusBadge({ tone, children, className }: { tone: StatusTone; children: string; className?: string }) {
  const { className: toneClass, Icon } = TONES[tone];
  return (
    <span
      data-slot="status-badge"
      data-tone={tone}
      className={cn(
        "inline-flex max-w-full items-start gap-1 rounded-full border px-2.5 py-0.5 text-left text-xs font-semibold leading-4 break-words",
        toneClass,
        className,
      )}
    >
      <Icon aria-hidden="true" className="mt-px size-3.5 shrink-0" strokeWidth={2} />
      <span className="min-w-0">{children}</span>
    </span>
  );
}
