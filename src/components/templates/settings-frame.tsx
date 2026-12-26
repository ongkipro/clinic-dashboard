// Volum's settings page: under the page title and a hairline, the sections as a column of ghost rows with icons at the left, the chosen
// section's cards (form-page.tsx) at the right. Below tier t3 of the page the column is one button that opens the same list.
// The cards fill the room beside the column (ADAPTIVE.md section 14). A wide page is used by what it has: without anything the rows of a card
// stand two beside each other (form-page.module.css), so a value and its "Ubah" stay near the name; `side`, the cards that explain or lead
// elsewhere, beside the main ones; `body="pair"`, the cards two beside each other; `body="fill"`, a table over the whole room.
// The column looks like the menu: the plate of what a section is about, solid for the open one, and the white chip, which leaves on the press.
import { cn } from "cn";
import { ChevronsUpDown } from "lucide-react";
import Link from "next/link";
import type { Subject } from "../../styles/tokens";
import { subjectOf } from "../shell/nav";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { Tile } from "../ui/tile";
import { CARD_PAIRS, STICKY_PANE } from "./tiers";

// group: a small label above the first section of a run ("Klinik", "Kasir"), for a long column. subject: what the section is about, when that
// is not the area its address stands in.
export type SettingsLink = { href: string; label: string; icon: React.ReactElement; active?: boolean; group?: string; subject?: Subject };

const plate = (x: SettingsLink) => <Tile size="sm" icon={x.icon} subject={x.subject ?? subjectOf(x.href)} />;

const STACK = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4";

/** Cards of unequal height in two columns from t5: each column runs on by itself, so a short card leaves no hole beside a long one. Read down
 *  the first column, then the second. Under t5 one below the other in the same order. For `body="fill"`. `early`: from t3 already,
 *  for cards of a few short lines on a page without a column of sections. */
export function TwoStacks({ left, right, early = false }: { left: React.ReactNode; right: React.ReactNode; early?: boolean }) {
  return (
    <div data-slot="two-stacks" className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", early ? "@t3/page:grid-cols-2" : "@t5/page:grid-cols-2")}>
      <div className={STACK}>{left}</div>
      <div className={STACK}>{right}</div>
    </div>
  );
}

export function SettingsFrame({ label, items, side, body, children }: {
  label: string; items: readonly SettingsLink[]; side?: React.ReactNode; body?: "fill" | "pair"; children: React.ReactNode;
}) {
  const current = items.find((i) => i.active);
  const heads = (i: number) => (items[i].group !== items[i - 1]?.group ? items[i].group : undefined);
  return (
    <div data-slot="settings-frame" className="@container min-w-0 border-t border-border pt-5">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t3/page:grid-cols-[13rem_minmax(0,1fr)] @t3/page:gap-8">
        <div className="min-w-0 @t3/page:hidden print:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" aria-label={`${label}: ${current?.label ?? "pilih bagian"}`} className="min-h-[44px] w-full max-w-sm justify-start px-3 text-left">
                {current && plate(current)}
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{current?.label ?? "Pilih bagian"}</span>
                <ChevronsUpDown aria-hidden="true" className="text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {items.map((x, i) => [
                heads(i) && <DropdownMenuLabel key={`g-${x.href}`} className="text-xs text-muted-foreground">{heads(i)}</DropdownMenuLabel>,
                <DropdownMenuItem key={x.href} asChild className="aria-[current=page]:bg-tint-select aria-[current=page]:font-medium">
                  <Link href={x.href} prefetch={false} aria-current={x.active ? "page" : undefined} className="no-underline">
                    {plate(x)}
                    <span className="min-w-0 [overflow-wrap:anywhere]">{x.label}</span>
                  </Link>
                </DropdownMenuItem>,
              ])}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <nav aria-label={label} className={cn("-m-1 hidden min-w-0 p-1 @t3/page:block print:hidden", STICKY_PANE)}>
          <ul className="chip-track m-0 grid list-none gap-1 p-0 [--chip-radius:var(--radius-field)]">
            {items.map((x, i) => (
              <li key={x.href} className="grid min-w-0 gap-1">
                {heads(i) && <span className={cn("chip-over px-2 text-xs font-medium text-muted-foreground", i > 0 && "mt-3")}>{heads(i)}</span>}
                <Link
                  href={x.href}
                  prefetch={false}
                  aria-current={x.active ? "page" : undefined}
                  className={cn(
                    "chip-item flex min-h-[var(--target)] min-w-0 items-center gap-2 rounded-md px-2 py-1 text-sm text-foreground no-underline transition-colors duration-[var(--dur-press)]",
                    // not while the chip is on its way here (data-pressed): a fill would lie over it
                    x.active ? "font-medium" : "not-data-pressed:hover:bg-tint-select [&:active:not([data-pressed])]:bg-pressed active:duration-0",
                  )}
                >
                  {plate(x)}
                  <span className="min-w-0 [overflow-wrap:anywhere]">{x.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {side ? (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t5/page:grid-cols-[minmax(0,2fr)_minmax(20em,1fr)]">
            <div className={STACK}>{children}</div>
            <div data-slot="settings-side" className={STACK}>{side}</div>
          </div>
        ) : body === "pair" ? <div data-slot="card-pairs" className={CARD_PAIRS}>{children}</div>
          : <div className={STACK}>{children}</div>}
      </div>
    </div>
  );
}
