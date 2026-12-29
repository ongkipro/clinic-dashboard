// UI-5 state patterns (10 §State Copy Patterns). Copy is passed in by the screen; these
// components fix the shape: loading is a skeleton with no text, empty states carry one
// action, errors carry recovery, blocked states say why and who can unblock.
import { cn } from "cn";
import { AlertCircle, CheckCircle2, Lock, ShieldAlert } from "lucide-react";
import Link from "next/link";
import type { Role } from "../../auth/policy";
import { mayOpen } from "../../lib/may-open";
import { NAV, ROLE_LABEL, SAYA } from "../shell/nav";
import { FILLED_LATER, NOT_USED } from "../shell/filled-later";
import { WhenOpen } from "../shell/not-open";
import { BackLink } from "../templates/back-link";
import { HEAD_BODY, HEAD_LINE, HEAD_TITLE } from "../templates/tiers";
import { LoadingHead, RefusedBack, RefusedHome, RefusedTabs, TitleMark, TitleTabs } from "../templates/title-tabs";
import { Button, buttonVariants } from "./button";
import { Skeleton } from "./skeleton";
import { StateTile } from "./state-tile";
import { Tile } from "./tile";
import { FailureCode } from "./failure-code";
import { SentNote } from "./sent-note";

export { Skeleton };

// Alone in a page's <main>, or before the page has one, it also draws the head (LoadingHead), so the page does not jump when it comes. `record`:
// this list stands for a record, so it draws the head also inside a list with its record; its shape follows from the address (shell/loading-place.ts).
const HEAD = "group/head mb-1.5 hidden min-w-0 grid-cols-[minmax(0,1fr)] low:mb-0.5 low:flex-wrap low:items-center low:gap-x-4 low:gap-y-2 [main:not(:has([data-slot=page-header]))>div[aria-busy]:only-of-type>&]:grid low:[main:not(:has([data-slot=page-header]))>div[aria-busy]:only-of-type>&]:flex [#konten>div>div[aria-busy]>&]:grid low:[#konten>div>div[aria-busy]>&]:flex";
export function LoadingList({ rows = 3, label = "Memuat", record }: { rows?: number; label?: string; record?: boolean }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
      <div data-slot="loading-head" className={cn(HEAD, record && "grid")}><LoadingHead alone={record} /></div>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

// Volum's state block: a tile in the colour of the page's subject (neutral for a closed page, red icon for an error), one line and one
// action, centred on a white card. An error stands there from the first frame.
function Panel({ children, role, icon, state }: { children: React.ReactNode; role: "status" | "alert"; icon: React.ReactNode; state?: string }) {
  return (
    <div role={role} data-state={state} className="flex min-w-0 flex-col items-center justify-center gap-3 rounded-[var(--radius-group)] border border-border bg-card px-4 py-10 text-center">
      {icon}
      {children}
    </div>
  );
}
const LINE = "m-0 max-w-md text-sm font-medium text-foreground [overflow-wrap:anywhere]";

// "Belum ada {objek}." + primary action. art: a scene (src/components/art) in place of the icon. children: a link to where the rows are.
// `state`: which empty it is, for a list that draws "empty" and "filtered-empty" with the same part (the console).
export function EmptyState({ message, action, onAction, art, state, children }: { message: string; action?: string; onAction?: () => void; art?: React.ReactNode; state?: string; children?: React.ReactNode }) {
  return (
    <Panel role="status" state={state} icon={art ?? <StateTile of="empty" />}>
      <p className={LINE}>{message}</p>
      {action && (
        <Button size="sm" className="mt-1" onClick={onAction}>
          {action}
        </Button>
      )}
      {children}
    </Panel>
  );
}

// "Tidak ada {objek} untuk filter ini." + "Hapus Filter"
export function FilteredEmptyState({ message, onClear }: { message: string; onClear?: () => void }) {
  return (
    <Panel role="status" icon={<StateTile of="filtered" />}>
      <p className={LINE}>{message}</p>
      <Button variant="outline" size="sm" className="mt-1" onClick={onClear}>
        Hapus Filter
      </Button>
    </Panel>
  );
}

// TD-51 message + "Coba Lagi". The message says only what could not be loaded; SentNote adds that a change may be stored, after a form was sent.
export function ErrorState({ message, onRetry, error }: { message: string; onRetry?: () => void; error?: unknown }) {
  return (
    <WhenOpen before={<EmptyState message={FILLED_LATER} />} ended={<EmptyState message={NOT_USED} />}>
      <Panel role="alert" icon={<AlertCircle aria-hidden="true" strokeWidth={1.75} className="size-8 shrink-0 text-destructive" />}>
        <p className={LINE}>{message}</p>
        <SentNote className="m-0 max-w-md text-sm text-muted-foreground [overflow-wrap:anywhere]" />
        <Button variant="outline" size="sm" className="mt-1" onClick={onRetry}>
          Coba Lagi
        </Button>
        <FailureCode error={error} />
      </Panel>
    </WhenOpen>
  );
}

// "Anda tidak memiliki akses ke {objek}.", whom the page is for, whom to ask (the two roles that manage staff access; no name, no phone:
// RULEBOOK ACCESS-28), and a way out. One of `page` and `roles` is always given, so every refusal says who may open it. It never renders <main>: the page does.
// - title: the page's name as H1. Give it instead of a PageTitle before this part: the head then keeps the lines the loading picture had.
// - back: the page's own way back; without it, or when the role may not open that page either, the nearest page above that it may.
// - page: the page's address in the menu (nav.ts, "/stok/kartu"); its roles are read there, so the line cannot drift. Left out when the
//   reader's own role is among them (then something else refused), or when the page is for every role.
// - roles: whom the page is for, when its menu row does not name them all (or it has none).
// - art: a scene (src/components/art) in place of the lock.
// - duty: the assignment (IAM-13) without which Admin Pusat is refused although the page is for that role.
// - role: the acting role (ctx.r); it names the button after its landing page. Without it the menu's own role does; outside the app "/" sends each role to its own.
export type Refusal = { object: string; role?: string; duty?: string; art?: React.ReactNode } & ({ page: string; roles?: readonly Role[] } | { page?: undefined; roles: readonly Role[] });
// Whom to ask for access: Owner and Admin Pusat manage it, and neither is sent to themselves.
const ask = (role?: string) => (role === "owner" ? null : role === "admin_pusat" ? "Hubungi Owner bila Anda membutuhkannya." : "Hubungi Owner atau Admin Pusat bila Anda membutuhkannya.");
const EITHER = new Intl.ListFormat("id", { type: "disjunction" });
const MENU = [...NAV.flatMap((g) => g.pages), ...SAYA];
export function PermissionState({ object, title, page, role, roles: named, duty, art, back }: Refusal & { title?: string; back?: { label: string; href: string } }) {
  const roles = named ?? [...new Set(MENU.filter((p) => p.href === page).flatMap((p) => p.roles))];
  const panel = (
    <Panel role="status" icon={art ?? <Tile icon={Lock} size="xl" />}>
      <div className="grid justify-items-center gap-1">
        <p className={LINE}>Anda tidak memiliki akses ke {object}.</p>
        {roles.length > 0 && roles.length < Object.keys(ROLE_LABEL).length && !roles.some((r) => r === role) && <p className="m-0 max-w-md text-balance text-xs text-muted-foreground [overflow-wrap:anywhere]">Halaman ini untuk peran {EITHER.format(roles.map((r) => ROLE_LABEL[r]))}.</p>}
        {duty && role === "admin_pusat" && <p className="m-0 max-w-md text-xs text-muted-foreground [overflow-wrap:anywhere]">Admin Pusat membukanya hanya dengan tugas {duty}.</p>}
        {ask(role) && <p className="m-0 max-w-md text-xs text-muted-foreground [overflow-wrap:anywhere]">{ask(role)}</p>}
      </div>
      <RefusedHome role={role} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-1 no-underline")} />
    </Panel>
  );
  // Under a title of the page's own: the height of the tabs the picture before it had (52 px), where that title has none.
  if (!title) return <><RefusedTabs role={role} under />{panel}</>;
  return (
    <div className="grid min-w-0 gap-4">
      {/* The head of every page (PageTitle, which this file cannot import back): the same plate, height and tabs. */}
      <header data-slot="page-header" data-line="" className="group/head grid min-w-0 grid-cols-[minmax(0,1fr)] low:flex low:flex-wrap low:items-center low:gap-x-4 low:gap-y-2 low:[&>[data-slot=page-back]]:basis-full">
        {back && (!role || mayOpen(role, back.href)) ? <BackLink {...back} /> : <RefusedBack role={role} />}
        <div data-slot="title-line" className={HEAD_LINE}>
          <TitleMark />
          <div className={HEAD_BODY}><h1 className={cn(HEAD_TITLE, "m-0 text-xl font-bold leading-7 tracking-[-0.02em] text-foreground [overflow-wrap:anywhere] min-[700px]:text-2xl min-[700px]:leading-8")}>{title}</h1></div>
        </div>
        <TitleTabs />
        <RefusedTabs role={role} />
      </header>
      {panel}
    </div>
  );
}

// "{alasan}. {siapa} dapat {membuka}." A caller's own trailing full stop is dropped, so the sentence never ends in "..".
const sentence = (s: string) => `${s.replace(/\.+$/, "")}.`;
export function BlockedState({ reason, unblock, link }: { reason: string; unblock: string; link?: { label: string; href: string } }) {
  return (
    <div role="status" className="flex min-w-0 items-start gap-3 rounded-[var(--radius-group)] border border-warning/25 bg-warning-soft/40 px-4 py-3">
      <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
      <p className="m-0 min-w-0 flex-1 text-sm">
        <span className="font-medium text-foreground">{sentence(reason)}</span>{" "}
        <span className="text-[var(--label-2)]">{sentence(unblock)}</span>
        {link && <span className="mt-2 block"><Button asChild variant="outline" size="sm"><Link href={link.href} className="no-underline">{link.label}</Link></Button></span>}
      </p>
    </div>
  );
}

// Short past tense, no exclamation.
export function SuccessNotice({ message }: { message: string }) {
  return (
    <p
      role="status"
      className="arrive m-0 flex items-center gap-2 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success"
    >
      <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
      <span>{message}</span>
    </p>
  );
}
