"use client";
// "Rincian cepat": the icon plate of a figure card is a button of its own that opens the parts of the figure in a sheet. Only for a figure whose
// parts the page has already read, so opening it asks the server nothing. The card itself stays the link to the records.
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { Subject } from "../../styles/tokens";
import { LayananSelesaiIcon, PiutangIcon, PrabayarIcon, UangMasukIcon } from "../art/figures";
import { buttonVariants } from "../ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle, DrawerTrigger } from "../ui/drawer";
import { Tile, type TileIcon } from "../ui/tile";

// The four figures with a subject; the other icons (kpi-icons.ts) stay on the server.
const ICON: Record<string, TileIcon> = { k1: UangMasukIcon, uang: UangMasukIcon, k2: LayananSelesaiIcon, k4: PiutangIcon, k5: PrabayarIcon };

export function FigureDetail({ id, subject, label, basis, value, href, children }: {
  id: string; subject?: Subject; label: string; basis?: string; value: string; href?: string; children: React.ReactNode;
}) {
  const Icon = ICON[id] ?? UangMasukIcon;
  return (
    <Drawer>
      <DrawerTrigger asChild>
        <button type="button" aria-label={`Rincian cepat ${label}`} className="figure-peek"><Tile icon={Icon} subject={subject} /></button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader icon={Icon} subject={subject}>
          <DrawerTitle>{label}</DrawerTitle>
          {basis && <DrawerDescription>{basis}</DrawerDescription>}
        </DrawerHeader>
        <div className="@container grid min-w-0 content-start gap-6 overflow-y-auto p-4">
          <p className="tabular m-0 text-2xl font-bold leading-8 tracking-tight text-foreground">{value}</p>
          {children}
          {href && <Link href={href} className={`${buttonVariants({ variant: "outline" })} justify-self-start no-underline`}>Lihat rincian<ChevronRight aria-hidden="true" className="size-4" /></Link>}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

/** One way of splitting the figure, inside the quick detail. */
export function DetailPart({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="grid min-w-0 gap-3"><h3 className="m-0 text-sm font-semibold text-foreground">{title}</h3>{children}</section>;
}
