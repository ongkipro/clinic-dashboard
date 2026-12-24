// One open notice of KlinikMu as a clinic reads it: a line above every page, with the whole text behind "Lihat keterangan" (native details, so it
// works before the scripts and needs no style of its own in the console's preview). Text from the database is plain text.
import { ChevronDown, CircleAlert, Megaphone, Wrench } from "lucide-react";
import { KIND_LABEL, type NoticeKind, type NoticeState, PART_LABEL, STATE } from "../../modules/vendor/notices/labels";

export type Line = { id: string; kind: NoticeKind; title: string; body: string; parts: string[]; state: NoticeState; starts_at: string | null; ends_at: string | null; news: string | null; news_at: string | null };
const LOOK = {
  incident: { Icon: CircleAlert, box: "border-destructive/25 bg-danger-soft/50", ink: "text-destructive" },
  maintenance: { Icon: Wrench, box: "border-warning/25 bg-warning-soft/40", ink: "text-warning" },
  announcement: { Icon: Megaphone, box: "border-border bg-muted/60", ink: "text-primary" },
} as const;
const AT = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const at = (iso: string) => `${AT.format(new Date(iso))} WIB`;

/** `open`: the preview in the console stands open. */
export function NoticeLine({ notice: n, open }: { notice: Line; open?: boolean }) {
  const over = n.state === "done" || n.state === "withdrawn"; // the console's record of a closed one: calm, nothing is wrong any more
  const { Icon, box, ink } = over ? { Icon: LOOK[n.kind].Icon, box: LOOK.announcement.box, ink: "text-muted-foreground" } : LOOK[n.kind];
  const time = n.kind === "incident" ? [n.starts_at && `Mulai ${at(n.starts_at)}`, n.ends_at && `perkiraan selesai ${at(n.ends_at)}`] : [n.starts_at && at(n.starts_at), n.ends_at && `sampai ${at(n.ends_at)}`];
  return (
    <details open={open} data-notice={n.kind} className={`group min-w-0 rounded-[var(--radius-group)] border px-4 text-sm print:hidden ${box}`}>
      <summary className="flex min-h-[var(--target)] cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 py-2 [&::-webkit-details-marker]:hidden">
        <Icon aria-hidden="true" className={`size-4 shrink-0 ${ink}`} />
        <span className="min-w-0 flex-[1_1_14rem] [overflow-wrap:anywhere]"><span className="font-medium">{`${KIND_LABEL[n.kind]}: ${n.title}`}</span></span>
        <span className="inline-flex shrink-0 items-center gap-1 font-medium text-primary">Lihat keterangan<ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" /></span>
      </summary>
      <div className="grid min-w-0 gap-1.5 border-t border-border/60 py-3">
        <p className="m-0 [overflow-wrap:anywhere] whitespace-pre-line">{n.body}</p>
        {n.news && <p className="m-0 [overflow-wrap:anywhere] whitespace-pre-line"><span className="font-medium">{`Kabar terbaru${n.news_at ? ` ${at(n.news_at)}` : ""}: `}</span>{n.news}</p>}
        <p className="m-0 text-[var(--label-2)]">
          {[n.kind !== "announcement" && `Status: ${STATE[n.state].label}`, time.filter(Boolean).join(", "), n.parts.length > 0 && `Bagian: ${n.parts.map((p) => PART_LABEL[p] ?? p).join(", ")}`].filter(Boolean).join(" · ")}
        </p>
      </div>
    </details>
  );
}
