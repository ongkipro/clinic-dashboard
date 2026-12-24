// "Belum aktif" line: a neutral fact at the top of a screen whose queue nothing sends yet (first used on SATUSEHAT as "Mode uji").
// Not an error and not a blocked state: the work on the screen still saves.
import { StatusBadge } from "./status-badge";

export function NotActive({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <StatusBadge tone="neutral">Belum aktif</StatusBadge>
      <p className="m-0 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{children}</p>
    </div>
  );
}
