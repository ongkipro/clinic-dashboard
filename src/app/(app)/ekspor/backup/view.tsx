// Status Backup view (UX-32 ▸ Backup; DR-1; T-122 D7).
import { cn } from "cn";
import Link from "next/link";
import { buttonVariants } from "../../../../components/ui/button";
import { BlockedState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { ROUTE as EKSPOR } from "../model";
import { instant, TARGETS, type BackupModel, type Signal } from "./model";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

function SignalCard({ id, title, s, staleText }: { id: string; title: string; s: Signal; staleText: string }) {
  return (
    <li className="grid min-w-0 content-start gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs" data-signal={id} data-state={s.kind}>
      <p className={muted}>{title}</p>
      {s.kind === "not_measured" ? (
        <>
          {/* Unknown is not "fine": warning tone, and the honest reason (DEC-127 not_measured). */}
          <StatusBadge tone="warning" className="justify-self-start">Belum terpantau</StatusBadge>
          <p className={muted}>{`${s.why}.`}</p>
        </>
      ) : (
        <>
          <p className="m-0 text-base font-semibold [overflow-wrap:anywhere]">{`${instant(s.at)} WIB`}</p>
          {s.stale ? (
            <StatusBadge tone="warning" className="justify-self-start">{staleText}</StatusBadge>
          ) : (
            <StatusBadge tone="success" className="justify-self-start">Tercatat</StatusBadge>
          )}
          <p className={muted}>{`Bukti vendor: ${s.evidence}`}</p>
        </>
      )}
    </li>
  );
}

// F2-06 (a): the page container lives on <main> (page.tsx) like every other page; this view fills it.
export function BackupView({ model }: { model: BackupModel }) {
  return (
    <>
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h1 className="m-0 min-w-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground [overflow-wrap:anywhere]">Status Backup</h1>
        {model.kind === "ok" && (
          // F2-07: the catalogue's "tombol minta ekspor" — a button, not a lone text link.
          <Link href={EKSPOR} className={cn(buttonVariants({ variant: "secondary" }), "no-underline")}>
            Ekspor data klinik
          </Link>
        )}
      </header>
      {model.kind === "blocked" ? (
        <BlockedState reason={model.reason} unblock={model.unblock} />
      ) : (
        <>
          {model.backup.kind === "not_measured" && model.drill.kind === "not_measured" && (
            <p className={muted}>Status backup belum terhubung ke halaman ini. Tanyakan laporan backup terakhir kepada vendor.</p>
          )}
          <ul aria-label="Status backup dari vendor" className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-3 p-0">
            <SignalCard id="backup" title="Backup terakhir" s={model.backup} staleText="Lebih dari 26 jam" />
            <SignalCard id="drill" title="Uji pemulihan terakhir" s={model.drill} staleText="Lebih dari satu kuartal" />
          </ul>
          <section aria-labelledby="backup-target" className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
            <h2 id="backup-target" className="m-0 text-base font-semibold text-foreground">Target pemulihan</h2>
            <p className={muted}>
              {`Target vendor: data yang hilang paling banyak ${TARGETS.rpoMinutes} menit terakhir, layanan pulih dalam ${TARGETS.rtoHours} jam.`}
            </p>
            <p className={muted}>Angka ini target dari vendor, belum hasil uji. Pemulihan dilakukan oleh vendor, tidak dari halaman ini.</p>
          </section>
        </>
      )}
    </>
  );
}
