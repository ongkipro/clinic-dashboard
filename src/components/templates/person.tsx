// A person in a list or at the head of a record, as in Volum's users table: initials avatar, name in ink, one muted line under it.
// Names are never accent text; a name that opens its record has a chevron after it, as a card has after its label, because a tablet has no hover, and is
// underlined on hover and focus. ItemCell is the same without the avatar, for things.
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import { ProductPicture, StaffPhoto } from "../photo";
import { splitName } from "../shell/sidebar";
import { Avatar, AvatarFallback } from "../ui/avatar";
import { RecordLink } from "./list-record";
import { whole } from "./whole";

// "dr. Larasati Kusumawardhani, Sp.DVE (Dokter)" → LK: titles and brackets say nothing about who it is.
export function initialsOf(name: string): string {
  const parts = name
    .replace(/\([^)]*\)|,.*$|\b(?:dr|drg|prof|apt|ns|hj?)\.\s*/gi, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/** The clinic's mark: the initials of its name without the words nearly every clinic has ("PT Klinik Estetika Nusantara" → "EN"). */
export function clinicInitials(clinic: string): string {
  const own = clinic.replace(/\b(PT|CV|Klinik)\b\.?/gi, " ").trim();
  return initialsOf(own || clinic);
}

/** The name; with `role` (the role as the page shows it beside the name) its own bracket "(Dokter)" is only read aloud. */
export function PersonName({ name, role }: { name: string; role?: string }) {
  const [shown, rest] = role ? splitName(name, role) : [name, ""];
  return <>{shown}{rest && <span className="sr-only">{rest}</span>}</>;
}

/** `staffId`: of a staff member, whose photo stands over the initials when there is one. Never of a patient. */
export function PersonAvatar({ name, staffId, large = false }: { name: string; staffId?: string | null; large?: boolean }) {
  return (
    <Avatar aria-hidden="true" className={large ? "size-[min(3.5rem,72px)] min-[700px]:size-[min(4rem,80px)]" : "size-[min(2rem,44px)]"}>
      <AvatarFallback name={name} className={large ? "text-[min(1.375rem,28px)]" : "text-[min(0.75rem,18px)]"}>{initialsOf(name)}</AvatarFallback>
      {staffId && <StaffPhoto staffId={staffId} />}
    </Avatar>
  );
}

// No width of its own: it stands in the end padding of the name, so it never goes to a line alone.
const OPENS = <ChevronRight aria-hidden="true" className="-ml-3.5 inline size-3.5 align-[-0.15em] text-muted-foreground" />;

type Cell = { href?: string; detail?: React.ReactNode; badge?: React.ReactNode }; // badge: a StatusBadge beside the name, for a row without a status column

function NameCell({ href, detail, badge, avatar, children }: Cell & { avatar?: React.ReactNode; children: React.ReactNode }) {
  // in a cell of a table a name breaks between words only, so a crowded table never writes it letter by letter
  const face = (
    <>
      {avatar}
      <span className="grid min-w-0">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 [:is(td,th)_&]:min-w-min">
          <span className="min-w-0 text-sm leading-5 font-medium text-foreground underline-offset-2 [overflow-wrap:anywhere] [:is(td,th)_&]:[overflow-wrap:break-word] group-hover/name:underline group-focus-visible/name:underline">{href ? <><span className="pr-4">{children}</span>{OPENS}</> : children}</span>
          {badge}
        </span>
        {detail && <span className="text-xs leading-4 font-normal text-muted-foreground [overflow-wrap:anywhere] [:is(td,th)_&]:[overflow-wrap:break-word]">{whole(detail)}</span>}
      </span>
    </>
  );
  const box = "flex w-fit max-w-full min-w-0 items-center gap-2.5 text-left";
  // Not prefetched: opening a patient's record is written to the audit log.
  return href ? <RecordLink href={href} className={cn("group/name min-h-[var(--target)] min-w-[var(--target)] no-underline", box)}>{face}</RecordLink> : <span className={box}>{face}</span>;
}

export function PersonCell({ name, role, staffId, ...cell }: Cell & { name: string; role?: string; staffId?: string | null }) {
  return <NameCell {...cell} avatar={<PersonAvatar name={name} staffId={staffId} />}><PersonName name={name} role={role} /></NameCell>;
}

// PO-202612-0021, INV-KMG-202612-0140: our own document numbers stay on one line, a hyphen is no place to break them.
const DOC_NUMBER = /^[A-Z]{2,}(?:-[A-Z0-9]+)*-\d{6}-\d+$/;

/** The first cell of a table of things: the name as the row's link, its code or kind under it. `picture`: a product, with its photo or (null) the neutral box. */
export function ItemCell({ name, code, picture, ...cell }: Omit<Cell, "detail"> & { name: React.ReactNode; code?: React.ReactNode; picture?: string | null }) {
  return <NameCell {...cell} avatar={picture !== undefined && <ProductPicture file={picture} />} detail={code}>{typeof name === "string" && DOC_NUMBER.test(name) ? <span className="whitespace-nowrap">{name}</span> : name}</NameCell>;
}
