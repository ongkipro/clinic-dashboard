// The list of conversations (UX-17), as the left column of Volum's chat page: avatar, name, the time of the last message, one muted line and the
// state. Alone in the inbox a conversation is one line from t3; beside an open one (`current`) it is a narrow column. Message bodies never show here (W-10).
import { cn } from "cn";
import { UserRound } from "lucide-react";
import Link from "next/link";
import { Pager } from "../../../components/templates/data-table";
import { PersonAvatar } from "../../../components/templates/person";
import { Avatar, AvatarFallback } from "../../../components/ui/avatar";
import { StatusBadge } from "../../../components/ui/status-badge";
import { inboxSending } from "../../../lib/sending";
import { INBOX_PAGE, type InboxList, type InboxRow } from "../../../modules/messaging/inbox/inbox";
import type { RenderedContext } from "../../../modules/org/context/context";
import { SearchOverList } from "../../../components/templates/search-over-list";
import { searchInboxAction } from "./search-action";
import { labelText, phone, shortTime, waited } from "./labels";

export const nameOf = (c: InboxRow) => c.patient_name ?? c.contact_name ?? (c.contact_wa_id ? phone(c.contact_wa_id) : "Data dihapus");

// A contact known by its number only has no initials.
export const ContactAvatar = ({ name }: { name: string }) => /\p{L}/u.test(name) ? <PersonAvatar name={name} />
  : <Avatar aria-hidden="true" className="size-[min(2rem,44px)]"><AvatarFallback><UserRound className="size-4" /></AvatarFallback></Avatar>;

const LINE = "@t3/page:grid-cols-[minmax(0,3fr)_minmax(0,4fr)_minmax(0,4fr)_5em] @t3/page:items-center @t3/page:gap-x-4";
type ZoneOf = (branchId: string | null) => string;
export function Conversations({ label, rows, now, zoneOf, current }: { label: string; rows: InboxRow[]; now: string; zoneOf: ZoneOf; current?: string }) {
  // Two people of one name in the list: the end of the number tells them apart.
  const names = rows.map(nameOf);
  const twin = (c: InboxRow, i: number) => (c.contact_wa_id && names.some((n, j) => j !== i && n === names[i]) ? `Nomor akhir ${c.contact_wa_id.slice(-4)}` : null);
  return (
    <ul aria-label={label} className="m-0 grid min-w-0 list-none content-start divide-y divide-border p-0">
      {rows.map((c, i) => (
        <li key={c.id} className="min-w-0 py-1">
          {/* Not prefetched: opening a conversation reads a person's messages. */}
          <Link href={`/pesan/${c.id}`} prefetch={false} aria-current={c.id === current ? "page" : undefined}
            className={cn("flex min-w-0 items-start gap-2.5 rounded-md px-2 py-2.5 text-foreground no-underline transition-colors duration-[var(--dur-press)] active:bg-pressed active:duration-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring", c.id === current ? "bg-tint-select" : "hover:bg-accent")}>
            <ContactAvatar name={nameOf(c)} />
            <span className={cn("grid min-w-0 flex-1 gap-1", !current && LINE)}>
              <span className={cn("flex min-w-0 flex-wrap items-baseline justify-between gap-x-3", !current && "@t3/page:contents")}>
                <span className="min-w-0 flex-[1_1_6rem] text-sm font-medium [overflow-wrap:anywhere]">{nameOf(c)}</span>
                <time dateTime={c.last_activity_at} className={cn("shrink-0 text-xs tabular-nums text-muted-foreground", !current && "@t3/page:order-last @t3/page:text-right")}>{shortTime(c.last_activity_at, now, zoneOf(c.branch_id))}</time>
              </span>
              <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {[twin(c, i), c.branch_name ?? "Belum diarahkan ke cabang", c.assignee_name ? `Ditangani ${c.assignee_name}` : "Belum ditugaskan", c.window_open && inboxSending() ? "Bisa dibalas tanpa templat" : null].filter(Boolean).join(" · ")}
              </span>
              <span className={cn("flex min-w-0 flex-wrap gap-1.5 empty:hidden", !current && "@t3/page:empty:flex")}>
                {c.awaiting_reply && <StatusBadge tone="warning">{`Pasien menunggu ${waited(c.waiting_since, now)}`.trim()}</StatusBadge>}
                {!c.window_open && <StatusBadge tone="neutral">Hanya templat</StatusBadge>}
                {c.labels.map((x) => <StatusBadge key={x} tone="neutral">{labelText(x)}</StatusBadge>)}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// The columns of an open conversation ([id]/thread.tsx): the list at the left, from t2.
// Not a ListRecord: that starts at t4, and a tablet already has room for both.
export const INBOX_COLUMNS = "@t2/page:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] @t3/page:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]";

export function Inbox({ l, zoneOf, ctx, page, href, tools }: { list?: { label: string; count?: number }; tools?: React.ReactNode; l: InboxList; zoneOf: ZoneOf; ctx: RenderedContext; page: number; href: (page: number) => string }) {
  const from = (page - 1) * INBOX_PAGE;
  return (
    <SearchOverList ctx={ctx} action={searchInboxAction} noun="percakapan" tools={tools} also="termasuk yang selesai">
      <Conversations label="Percakapan" rows={l.conversations} now={l.now} zoneOf={zoneOf} />
      <Pager text={l.total > INBOX_PAGE ? `Percakapan ${from + 1} sampai ${from + l.conversations.length} dari ${l.total}.` : `Menampilkan ${l.total} percakapan.`}
        pages={{ current: page, count: Math.ceil(l.total / INBOX_PAGE), href }} />
    </SearchOverList>
  );
}
