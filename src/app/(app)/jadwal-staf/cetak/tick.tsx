"use client";
// One tick above the paper: the choice is in the address, so the same paper opens again.
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";

export function Tick({ on, href, children }: { on: boolean; href: string; children: string }) {
  const router = useRouter();
  const [, start] = useTransition();
  const [shown, show] = useOptimistic(on);
  return (
    <label className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-2 text-sm text-foreground">
      <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={shown} onChange={() => start(() => { show(!shown); router.replace(href, { scroll: false }); })} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </label>
  );
}
