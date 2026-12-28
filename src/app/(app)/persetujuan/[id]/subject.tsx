// The record behind a request (FLOW-01, UX-26): its facts, the old and new values, the lines it changes and a link to the record; and
// the way to the next request. Copy and rules in ../subject-model.ts.
import Link from "next/link";
import { cn } from "cn";
import { ArrowRight, ExternalLink } from "lucide-react";
import { buttonVariants } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import type { SubjectLine, SubjectView } from "../subject-model";
import type { QueueView } from "../data";

const muted = "text-xs text-muted-foreground";

// Old → new: two columns where there is room; the words "Sebelum" / "Sesudah" carry the meaning, never colour alone.
export function Pair({ before, after, heads = ["Sebelum", "Sesudah"] }: { before: string; after: string; heads?: [string, string] }) {
  return (
    <span className="grid min-w-0 gap-2 sm:grid-cols-2 sm:gap-3">
      <span className="grid min-w-0 content-start gap-0.5"><span className={muted}>{heads[0]}</span><span className="tabular-nums [overflow-wrap:anywhere]">{before}</span></span>
      <span className="grid min-w-0 content-start gap-0.5"><span className={muted}>{heads[1]}</span><span className="font-medium tabular-nums text-foreground [overflow-wrap:anywhere]">{after}</span></span>
    </span>
  );
}
function Line({ l }: { l: SubjectLine }) {
  return (
    <li className="grid min-w-0 gap-1.5 border-t border-border py-3 first:border-t-0 first:pt-0 last:pb-0">
      <span className="grid min-w-0 gap-0.5">
        <span className="font-medium text-foreground [overflow-wrap:anywhere]">{l.title}</span>
        <span className={`${muted} [overflow-wrap:anywhere]`}>{l.detail}</span>
      </span>
      {l.before !== undefined ? <Pair before={l.before} after={l.after} heads={l.heads} /> : <span className="tabular-nums [overflow-wrap:anywhere]">{l.after}</span>}
      {l.note && <span className="text-sm tabular-nums text-muted-foreground [overflow-wrap:anywhere]">{l.note}</span>}
    </li>
  );
}

const SHOWN = 20; // the rest folds open: every changed line stays readable here
export function SubjectSection({ v, own = false }: { v: SubjectView | null; /** the reader asked for it: nobody to call, nothing to decide */ own?: boolean }) {
  if (!v) return <p className="m-0 text-muted-foreground">Data di balik permintaan ini tidak dapat ditampilkan.{!own && " Hubungi pengaju sebelum memutuskan."}</p>;
  return (
    <div className="grid min-w-0 gap-4">
      {v.facts.length > 0 && (
        <dl className="m-0 grid min-w-0 gap-3 sm:grid-cols-2">
          {v.facts.map((f) => <div key={f.label} className="grid min-w-0 content-start gap-0.5"><dt className={muted}>{f.label}</dt><dd className="m-0 tabular-nums [overflow-wrap:anywhere]">{f.value}</dd></div>)}
        </dl>
      )}
      {v.changes.length > 0 && (
        <dl className="m-0 grid min-w-0 gap-3">
          {v.changes.map((c) => (
            <div key={c.label} className="grid min-w-0 gap-1.5 border-t border-border pt-3"><dt className="font-medium text-foreground">{c.label}</dt><dd className="m-0"><Pair before={c.before} after={c.after} heads={c.heads} /></dd></div>
          ))}
        </dl>
      )}
      {v.lines.length > 0 && (
        <div className="grid min-w-0 gap-3 border-t border-border pt-3">
          <h3 className="m-0 text-sm font-semibold text-foreground">{v.linesLabel}</h3>
          <ul className="m-0 grid min-w-0 list-none p-0">{v.lines.slice(0, SHOWN).map((l, i) => <Line key={i} l={l} />)}</ul>
          {v.lines.length > SHOWN && (
            <Disclosure summary={`Tampilkan ${v.lines.length - SHOWN} baris lain`}>
              <ul className="m-0 grid min-w-0 list-none p-0 pt-3">{v.lines.slice(SHOWN).map((l, i) => <Line key={i} l={l} />)}</ul>
            </Disclosure>
          )}
        </div>
      )}
      {v.link && <Link href={v.link.href} className={cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline")}><ExternalLink aria-hidden="true" />{v.link.label}</Link>}
    </div>
  );
}

// Under the title: what was just decided (from the database, not from the address), and how many wait.
export function QueueBar({ q, decided }: { q: QueueView; decided: boolean }) {
  if (q.waiting === 0 && !decided && !q.done) return null;
  return (
    <div className="grid min-w-0 gap-2">
      {q.done && !decided && (
        <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success [overflow-wrap:anywhere]">
          {`${q.done.label} ${q.done.approved ? "disetujui" : "ditolak"}. Ini permintaan berikutnya. `}
          <Link href={`/persetujuan/${q.done.id}`} className="font-semibold text-success underline">Lihat yang tadi</Link>
        </p>
      )}
      <nav aria-label="Antrean persetujuan" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>{q.waiting === 0 ? "Tidak ada permintaan lain yang menunggu Anda." : decided ? `${q.waiting} permintaan masih menunggu Anda.` : `${q.waiting} permintaan lain menunggu Anda.`}</span>
        {q.next && <Link href={`/persetujuan/${q.next}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Permintaan berikutnya<ArrowRight aria-hidden="true" /></Link>}
      </nav>
    </div>
  );
}
