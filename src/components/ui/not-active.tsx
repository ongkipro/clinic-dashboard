// "Belum aktif": what nothing sends yet, at the top of a screen whose queue still fills (first used on SATUSEHAT). It changes how the reader works, so it
// is a notice over the full width; not an error and not a blocked state: the work on the screen still saves.
import { cn } from "cn";
import { StatusBadge } from "./status-badge";

export function NotActive({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div role="note" data-slot="not-active" className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--radius-group)] border border-border bg-muted px-4 py-2.5", className)}>
      <StatusBadge tone="neutral">Belum aktif</StatusBadge>
      <p className="m-0 min-w-0 max-w-none flex-[1_1_20rem] text-pretty text-sm text-foreground [overflow-wrap:anywhere]">{children}</p>
    </div>
  );
}
