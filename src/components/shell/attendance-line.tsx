"use client";
// The box of the reminder; it leaves on the page it leads to.
import { usePathname } from "next/navigation";

export function ReminderLine({ children }: { children: React.ReactNode }) {
  return usePathname() === "/saya/kehadiran" ? null : (
    <section aria-label="Kehadiran" className="mb-4 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--radius-group)] border border-warning/25 bg-warning-soft/40 px-4 py-1 text-sm print:hidden">{children}</section>
  );
}
