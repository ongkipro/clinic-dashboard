// The one branch picker of a page that shows one branch at a time (ListPage's `branch` slot). The header sets the branch; this shows only
// when the header cannot name what the page shows: it says "Semua Cabang", or the address picked another branch (?cabang=). With `all`
// it always shows: hidden on the header's own branch, it would leave no way back to every branch.
// Not a client file: server pages call branchHref, and a function of a client file throws there (the menu inside is a client component).
import { Check, CirclePlus } from "lucide-react";
import Link from "next/link";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";

// path?…keep&cabang=id; an empty id ("Semua Cabang") and empty `keep` values are left out.
export function branchHref(path: string, id: string, keep: Record<string, string | undefined> = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...keep, cabang: id })) if (v) q.set(k, v);
  return q.size > 0 ? `${path}?${q}` : path;
}

export function BranchSelect({ ctx, branches, active, path, keep, all = false }: {
  ctx: { b: string }; // the rendered context: b is the header's branch, "" = Semua Cabang
  branches: readonly { id: string; name: string }[];
  active: string; // the branch the page shows, "" = all of them (with `all`)
  path: string;
  keep?: Record<string, string | undefined>; // other query values that stay
  all?: boolean; // the page can also show every branch at once
}) {
  if (branches.length < 2 || (!all && ctx.b !== "" && ctx.b === active)) return null;
  const items = all ? [{ id: "", name: "Semua Cabang" }, ...branches] : branches;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" data-slot="branch-select" className="min-w-0 border-dashed border-border text-left hover:border-border">
          <CirclePlus aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {/* Below 1280 px the word is only read aloud, so search, branch and filters keep one row beside the open sidebar. */}
            <span className="font-normal text-muted-foreground max-[1279px]:sr-only">Cabang: </span>
            {items.find((b) => b.id === active)?.name ?? "Pilih cabang"}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-(--radix-dropdown-menu-trigger-width) max-w-[min(20rem,calc(100vw-2rem))]">
        {items.map((b) => (
          <DropdownMenuItem key={b.id} asChild className="min-h-8 max-md:min-h-[44px] pointer-coarse:min-h-[44px] justify-between gap-3 px-2 [overflow-wrap:anywhere] aria-[current=true]:font-medium">
            <Link href={branchHref(path, b.id, keep)} prefetch={false} aria-current={b.id === active ? "true" : undefined}>
              {b.name}
              {b.id === active && <Check aria-hidden="true" className="text-primary" />}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
