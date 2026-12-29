"use client";
// The page's own tabs (period, branch, view) folded into one button on the title line, for a phone where a second track under the tabs of
// the sibling pages would push the figures down, and any track that does not fit where it stands (ui/tab-row.tsx). `named`: a filter says what
// it filters, "Status: Semua"; so do the tabs of sibling pages, else the button would only repeat the title. When closed it says how much waits in the
// other tabs ("4 di tab lain"): a bare number would be read as the count of the page. It names the chosen tab; the menu holds the same links.
import { cn } from "cn";
import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import type { LinkTabItem } from "../ui/link-tabs";
import { usePlainLayers } from "../ui/plain-layers";

export function TabMenu({ label, items, named = false, waits = false, className }: { label: string; items: readonly LinkTabItem[]; named?: boolean; /** the counts are of work that waits */ waits?: boolean; className?: string }) {
  const plain = usePlainLayers();
  const now = items.find((i) => i.active)?.label ?? label;
  const elsewhere = waits ? items.reduce((n, i) => n + (i.active ? 0 : i.count ?? 0), 0) : 0;
  return (
    <DropdownMenu modal={!plain}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" aria-label={`${now === label ? label : `${label}: ${now}`}${elsewhere ? `, ${elsewhere} menunggu di tab lain` : ""}`} className={cn("min-w-0 gap-1.5 px-2.5 has-[>svg]:px-2.5", "max-[699px]:max-w-[min(13rem,calc(100vw-86px))]", className)}>
          <span className="truncate">{named && now !== label ? <><span className="font-normal text-muted-foreground">{`${label}: `}</span>{now}</> : now}</span>{elsewhere > 0 && <span className="tabular rounded-full bg-tint-select px-1.5 text-xs leading-5 font-medium whitespace-nowrap text-tint-ink">{`${elsewhere} di tab lain`}</span>}<ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto max-w-[min(20rem,calc(100vw-2rem))]">
        {items.map((i) => (
          <DropdownMenuItem key={`${i.href}|${i.label}`} asChild className="min-h-8 max-md:min-h-[44px] pointer-coarse:min-h-[44px]">
            <Link href={i.href} prefetch={false} aria-current={i.active ? "true" : undefined}>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{i.label}{typeof i.count === "number" && <span className="tabular text-xs text-muted-foreground"> ({i.count})</span>}</span>
              {i.active && <Check aria-hidden="true" />}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
