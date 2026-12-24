"use client";
// One filter of Jadwal as a menu of links ("Tenaga: Semua"): a branch may have twenty performers, and a row of twenty pills pushed the day's
// appointments off a phone. The look and the behaviour of BranchSelect (components/shell/branch-select.tsx).
import { Check, CirclePlus } from "lucide-react";
import Link from "next/link";
import { Button } from "../../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../components/ui/dropdown-menu";

export function FilterSelect({ label, items }: { label: string; items: { label: string; href: string; active: boolean }[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" data-slot="filter-select" className="min-w-0 border-dashed border-border text-left hover:border-border">
          <CirclePlus aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="font-normal text-muted-foreground">{`${label}: `}</span>
            {items.find((x) => x.active)?.label ?? items[0].label}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-(--radix-dropdown-menu-trigger-width) max-w-[min(20rem,calc(100vw-2rem))]">
        {items.map((x) => (
          <DropdownMenuItem key={x.href} asChild className="min-h-8 max-md:min-h-[44px] pointer-coarse:min-h-[44px] justify-between gap-3 px-2 [overflow-wrap:anywhere] aria-[current=true]:font-medium">
            <Link href={x.href} prefetch={false} aria-current={x.active ? "true" : undefined}>
              {x.label}
              {x.active && <Check aria-hidden="true" className="text-primary" />}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
