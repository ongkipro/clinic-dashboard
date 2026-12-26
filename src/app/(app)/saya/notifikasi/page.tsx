// Notifikasi (Saya › Notifikasi, 19:229, PR-54; HYG-NAV-1): what the acting staff member may see (notifications_read RLS: addressed to
// them, or to their acting role at an allowed branch), newest first and grouped per day, segments Perlu Dikerjakan (what the bell counts) · Kabar (only tells something) · Semua. A row with a page
// is that link as a whole; Tandai Selesai acknowledges for everyone, Tandai Dibaca for this person only. Labels and subject links only: no clinical content is stored on a
// notification.
import { connection } from "next/server";
import { cn } from "cn";
import { Bell, Check, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BeresScene } from "../../../../components/art/scenes";
import { ListPage } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { CardHeader } from "../../../../components/ui/card";
import { EmptyState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { list, openCounts } from "../../../../modules/notifications/notifications";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { byDay } from "./days";
import { AckForm, NewsLink, ReadAll, ToBranch } from "./forms";
import { requestLines } from "./request-lines";
import { subjectLink } from "./links";

export const metadata: Metadata = { title: "Notifikasi" };
const TITLE = "Notifikasi";
const LIMIT = 100;
const clock = new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "Asia/Jakarta" });
const stamp = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
// The link covers its row.
const WHOLE = "no-underline after:absolute after:inset-0 after:content-[''] focus-visible:outline-none! focus-visible:after:outline-2 focus-visible:after:outline-offset-[-2px] focus-visible:after:outline-ring";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection(); // the time below is the time of the request
  const sp = await searchParams;
  const view = sp.tampilan === "semua" ? "semua" : sp.tampilan === "kabar" ? "kabar" : "kerja";
  const all = view === "semua";
  const drawn = new Date();
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "notifikasi", page: "/saya/notifikasi" }} />;
  const { rows, more, about, counts } = await withTenantContext(await appPool(), rc.active.context, async (db) => {
    const read = await list(db, { open: !all, part: all ? undefined : view === "kabar" ? "news" : "work", limit: LIMIT + 1 });
    const found = read.slice(0, LIMIT);
    return { counts: await openCounts(db), rows: found, more: read.length > LIMIT, about: await requestLines(db, found, rc.active.context.actingRole) }; // what a decided request was about; which visit an intake belongs to
  });
  const viewer = { role: rc.active.context.actingRole, branchId: rc.active.context.activeBranchId };
  const filters = [
    { label: "Perlu dikerjakan", href: "/saya/notifikasi", active: view === "kerja", count: counts.work },
    { label: "Kabar", href: "/saya/notifikasi?tampilan=kabar", active: view === "kabar", count: counts.news },
    { label: "Semua", href: "/saya/notifikasi?tampilan=semua", active: all },
  ];
  const ctx = renderedContext(rc.active.context);
  // A notification of another branch than the one the top bar names says its own: one product in two branches is two lines.
  const branchOf = (id: string | null) => {
    const b = id === viewer.branchId || rc.active.branches.length < 2 ? undefined : rc.active.branches.find((x) => x.id === id);
    return b ? `${b.name} · ` : "";
  };
  const days = byDay(rows, new Date());
  // From t5 the days stand in pairs; a single day has the row, and its notifications stand in pairs, so a button stays near its text.
  const wide = days.length === 1 && days[0].rows.length > 1 && "@t5/page:-mb-px @t5/page:grid-cols-2 @t5/page:divide-y-0 @t5/page:[&>li]:border-b";
  return (
    <Announcer key={view}>
      <ListPage pair as="section" title={TITLE} subtitle={view === "kabar" ? "Hanya untuk diketahui. Kabar yang Anda buka langsung dianggap dibaca." : rows.some((n) => n.open && !n.news) ? "Hilang sendiri saat pekerjaannya selesai. Tandai Selesai berlaku untuk semua staf yang menerimanya." : "Hal yang perlu Anda ketahui atau kerjakan, terbaru dulu."} filters={filters}
        toolbar={
          <>
            <Announcement />
            {view === "kabar" && rows.length > 0 && <ReadAll ctx={ctx} until={drawn.toISOString()} />}
          </>
        }
        state={rows.length === 0 && all ? { kind: "empty", message: "Belum ada notifikasi." } : { kind: "rows" }}>
        {rows.length === 0 && (
          <div className="@container min-w-0"><EmptyState art={<BeresScene />} message={view === "kabar" ? "Tidak ada kabar baru." : counts.news > 0 ? "Semua pekerjaan sudah selesai. Kabar baru ada di Kabar." : "Semua notifikasi sudah selesai."} /></div>
        )}
        {days.map((d) => (
          <section key={d.day} aria-labelledby={`hari-${d.day}`} className="min-w-0 overflow-hidden rounded-[var(--radius-group)] border border-border bg-card [--card-spacing:1rem] min-[700px]:[--card-spacing:1.5rem]">
            <CardHeader className="border-b py-4 [.border-b]:pb-4"><h2 id={`hari-${d.day}`} className="m-0 text-base font-semibold text-foreground">{d.label}</h2></CardHeader>
            <ul aria-labelledby={`hari-${d.day}`} className={cn("m-0 grid min-w-0 list-none divide-y divide-border p-0", wide)}>
              {d.rows.map((n) => {
                const { href, elsewhere } = subjectLink(n, viewer);
                // Open: a title of weight 500, and where the states mix also the word. Done: a plain title and who closed it.
                const done = !n.open; // work: the step is done, or somebody marked it; news: read
                const title = cn("w-fit max-w-full min-w-0 text-sm text-foreground [overflow-wrap:anywhere]", done ? "font-normal" : "font-medium");
                return (
                  <li key={n.id} data-open={done ? undefined : "true"} className={cn("relative flex min-w-0 items-center gap-3 px-(--card-spacing) py-3", href && "transition-colors hover:bg-accent")}>
                    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center self-start rounded-full bg-muted text-muted-foreground [&_svg]:size-4">{done ? <Check /> : <Bell />}</span>
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
                      <div className={"grid min-w-0 flex-[1_1_14rem] gap-0.5"}>
                        {href
                          ? <span className="min-w-0">{n.news && !done ? <NewsLink ctx={ctx} id={n.id} href={href} className={cn(title, WHOLE)}>{n.label}</NewsLink> : <Link href={href} className={cn(title, WHOLE)}>{n.label}</Link>}</span> /* the whole row is the target, so the title stays an inline line */
                          : <span className={title}>{n.label}</span>}
                        {about.has(n.id) && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{about.get(n.id)}</p>}
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          {all && !done && (n.news ? <StatusBadge tone="neutral">Belum dibaca</StatusBadge> : <StatusBadge tone="warning">Belum selesai</StatusBadge>)}
                          <p className={muted}>{!elsewhere && branchOf(n.branchId)}<time dateTime={n.createdAt.toISOString()}>{`${clock.format(n.createdAt)} WIB`}</time>{n.acknowledged ? ` · Selesai, ditandai ${n.acknowledged.name || "staf"} ${stamp.format(n.acknowledged.at)} WIB` : n.news ? (done ? " · Sudah dibaca" : "") : n.settledAt ? ` · Selesai, sudah dikerjakan ${stamp.format(n.settledAt)} WIB` : ""}</p>
                        </div>
                        {elsewhere && (() => { const b = rc.active.branches.find((x) => x.id === n.branchId); return <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground"><span className="min-w-0 [overflow-wrap:anywhere]">{`Untuk membukanya, pindah dulu ke ${b?.name ?? "cabang lain"}.`}</span>{b && <ToBranch ctx={ctx} branch={b} />}</div>; })()}
                      </div>
                      {!done && <AckForm ctx={ctx} id={n.id} label={n.label} news={n.news} />}
                    </div>
                    {href && <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {more && <p role="status" className={muted}>{`Menampilkan ${LIMIT} notifikasi terbaru.`}</p>}
      </ListPage>
    </Announcer>
  );
}

export default function NotifikasiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat notifikasi" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
