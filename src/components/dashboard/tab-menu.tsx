"use client";
// The page's own tabs (period, branch, view) folded into one button on the title line, for a phone where a second track under the tabs of
// the sibling pages would push the figures down. It names the chosen tab; the menu holds the same links.
import { cn } from "cn";
import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import type { LinkTabItem } from "../ui/link-tabs";

export function TabMenu({ label, items, className }: { label: string; items: readonly LinkTabItem[]; className?: string }) {
  const now = items.find((i) => i.active)?.label ?? label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" aria-label={now === label ? label : `${label}: ${now}`} className={cn("min-w-0 gap-1.5 px-2.5 has-[>svg]:px-2.5 max-[699px]:max-w-[9.5rem]", className)}>
          <span className="truncate">{now}</span><ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto max-w-[min(20rem,calc(100vw-2rem))]">
        {items.map((i) => (
          <DropdownMenuItem key={`${i.href}|${i.label}`} asChild className="min-h-8 max-md:min-h-[44px] pointer-coarse:min-h-[44px]">
            <Link href={i.href} prefetch={false} aria-current={i.active ? "true" : undefined}>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{i.label}</span>
              {i.active && <Check aria-hidden="true" />}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
