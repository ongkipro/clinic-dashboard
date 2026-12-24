// A person in a list or at the head of a record, as in Volum's users table: initials avatar, name in ink, one muted line under it.
// Names are never accent text; a link underlines its name on hover and focus. ItemCell is the same without the avatar, for things.
import { cn } from "cn";
import { splitName } from "../shell/sidebar";
import { Avatar, AvatarFallback } from "../ui/avatar";
import { RecordLink } from "./list-record";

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

/** The name; with `role` (the role as the page shows it beside the name) its own bracket "(Dokter)" is only read aloud. */
export function PersonName({ name, role }: { name: string; role?: string }) {
  const [shown, rest] = role ? splitName(name, role) : [name, ""];
  return <>{shown}{rest && <span className="sr-only">{rest}</span>}</>;
}

export function PersonAvatar({ name, large = false }: { name: string; large?: boolean }) {
  return (
    <Avatar aria-hidden="true" className={large ? "size-[min(3.5rem,72px)] min-[700px]:size-[min(4rem,80px)]" : "size-[min(2rem,44px)]"}>
      <AvatarFallback name={name} className={large ? "text-[min(1.375rem,28px)]" : "text-[min(0.75rem,18px)]"}>{initialsOf(name)}</AvatarFallback>
    </Avatar>
  );
}

type Cell = { href?: string; detail?: React.ReactNode; badge?: React.ReactNode }; // badge: a StatusBadge beside the name, for a row without a status column

function NameCell({ href, detail, badge, avatar, children }: Cell & { avatar?: React.ReactNode; children: React.ReactNode }) {
  // in a cell of a table a name breaks between words only, so a crowded table never writes it letter by letter
  const face = (
    <>
      {avatar}
      <span className="grid min-w-0">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 [:is(td,th)_&]:min-w-min">
          <span className="min-w-0 text-sm leading-5 font-medium text-foreground underline-offset-2 [overflow-wrap:anywhere] [:is(td,th)_&]:[overflow-wrap:break-word] group-hover/name:underline group-focus-visible/name:underline">{children}</span>
          {badge}
        </span>
        {detail && <span className="text-xs leading-4 font-normal text-muted-foreground [overflow-wrap:anywhere] [:is(td,th)_&]:[overflow-wrap:break-word]">{detail}</span>}
      </span>
    </>
  );
  const box = "flex w-fit max-w-full min-w-0 items-center gap-2.5 text-left";
  // Not prefetched: opening a patient's record is written to the audit log.
  return href ? <RecordLink href={href} className={cn("group/name min-h-[var(--target)] min-w-[var(--target)] no-underline", box)}>{face}</RecordLink> : <span className={box}>{face}</span>;
}

export function PersonCell({ name, role, ...cell }: Cell & { name: string; role?: string }) {
  return <NameCell {...cell} avatar={<PersonAvatar name={name} />}><PersonName name={name} role={role} /></NameCell>;
}

/** The first cell of a table of things: the name as the row's link, its code or kind under it. */
export function ItemCell({ name, code, ...cell }: Omit<Cell, "detail"> & { name: string; code?: React.ReactNode }) {
  return <NameCell {...cell} detail={code}>{name}</NameCell>;
}
