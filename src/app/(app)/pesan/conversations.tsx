// The list of conversations (UX-17), as the left column of Volum's chat page: avatar, name, the time of the last message, one muted line and the
// state. Used by the inbox and beside an open conversation (`current`). Message bodies never show here (W-10).
import { cn } from "cn";
import { UserRound } from "lucide-react";
import Link from "next/link";
import { ChooseRecord } from "../../../components/templates/choose-record";
import { PersonAvatar } from "../../../components/templates/person";
import { Avatar, AvatarFallback } from "../../../components/ui/avatar";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { InboxList, InboxRow } from "../../../modules/messaging/inbox/inbox";
import { phone, shortTime, waited } from "./labels";

export const nameOf = (c: InboxRow) => c.patient_name ?? c.contact_name ?? (c.contact_wa_id ? phone(c.contact_wa_id) : "Data dihapus");

// A contact known by its number only has no initials.
export const ContactAvatar = ({ name }: { name: string }) => /\p{L}/u.test(name) ? <PersonAvatar name={name} />
  : <Avatar aria-hidden="true" className="size-[min(2rem,44px)]"><AvatarFallback><UserRound className="size-4" /></AvatarFallback></Avatar>;

export function Conversations({ label, rows, now, current }: { label: string; rows: InboxRow[]; now: string; current?: string }) {
  return (
    <ul aria-label={label} className="m-0 grid min-w-0 list-none content-start divide-y divide-border p-0">
      {rows.map((c) => (
        <li key={c.id} className="min-w-0 py-1">
          {/* Not prefetched: opening a conversation reads a person's messages. */}
          <Link href={`/pesan/${c.id}`} prefetch={false} aria-current={c.id === current ? "page" : undefined}
            className={cn("flex min-w-0 items-start gap-2.5 rounded-md px-2 py-2.5 text-foreground no-underline transition-colors duration-[var(--dur-press)] active:bg-pressed active:duration-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring", c.id === current ? "bg-tint-select" : "hover:bg-accent")}>
            <ContactAvatar name={nameOf(c)} />
            <span className="grid min-w-0 flex-1 gap-1">
              <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0 flex-[1_1_6rem] text-sm font-medium [overflow-wrap:anywhere]">{nameOf(c)}</span>
                <time dateTime={c.last_activity_at} className="shrink-0 text-xs tabular-nums text-muted-foreground">{shortTime(c.last_activity_at, now)}</time>
              </span>
              <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {[c.branch_name ?? "Belum diarahkan ke cabang", c.assignee_name ? `Ditangani ${c.assignee_name}` : "Belum ditugaskan", c.window_open ? "Bisa dibalas tanpa templat" : null].filter(Boolean).join(" · ")}
              </span>
              <span className="flex min-w-0 flex-wrap gap-1.5 empty:hidden">
                {c.awaiting_reply && <StatusBadge tone="warning">{`Pasien menunggu ${waited(c.waiting_since, now)}`.trim()}</StatusBadge>}
                {!c.window_open && <StatusBadge tone="neutral">Hanya templat</StatusBadge>}
                {c.labels.map((x) => <StatusBadge key={x} tone="neutral">{x}</StatusBadge>)}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// The list at the left; at the right, from t2, the place of the open conversation. The columns are those of an open one ([id]/thread.tsx).
// Not a ListRecord: that starts at t4, and a tablet already has room for both.
export const INBOX_COLUMNS = "@t2/page:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] @t3/page:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]";

export function Inbox({ l }: { l: InboxList }) {
  return (
    <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 @t5/page:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]", INBOX_COLUMNS)}>
      <div className="grid min-w-0 content-start gap-1">
        <p className="m-0 px-2 text-xs tabular-nums text-muted-foreground">{`Menampilkan ${l.conversations.length} percakapan`}</p>
        <Conversations label="Percakapan" rows={l.conversations} now={l.now} />
      </div>
      <div className="[--choose:none] @t2/page:[--choose:grid]">
        <ChooseRecord title="Pilih percakapan" text={`Buka satu nama di daftar untuk membaca pesannya${l.can_write ? " dan membalas" : ""}. Target balasan pertama ${l.sla_minutes} menit.`} />
      </div>
    </div>
  );
}
