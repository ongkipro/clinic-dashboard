// Ekspor Data view (UX-32, PR-52; T-122).
// Single primary action (Mulai Ekspor); download is a guarded POST form (never GET/prefetch).
import { cn } from "cn";
import Link from "next/link";
import { buttonVariants } from "../../../components/ui/button";
import { BlockedState } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { RenderedContext } from "../../../modules/org/context/context";
import { DownloadExportForm, StartExportForm } from "./forms";
import { failureText, instant, remaining, ROUTE, size, STATE_LABEL, type EksporModel, type Job } from "./model";

const TITLE = "Ekspor Data Klinik";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

function JobRow({ j, now, ctx }: { j: Job; now: string; ctx: RenderedContext | null }) {
  const st = STATE_LABEL[j.state];
  const left = j.state === "ready" ? remaining(j.expiresAt, now) : null;
  return (
    <li
      className="grid min-w-0 gap-2 border-b border-[var(--separator)] px-4 py-[11px] last:border-b-0 [border-bottom-width:0.5px]"
      data-state={j.state}
      data-export-id={j.id}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <span className="font-semibold [overflow-wrap:anywhere]">{`Diminta ${instant(j.requestedAt)}`}</span>
        <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
      </div>
      <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-x-4 gap-y-1">
        <div className="min-w-0">
          <dt className={muted}>Ukuran</dt>
          <dd className="tabular m-0">{size(j.sizeBytes)}</dd>
        </div>
        <div className="min-w-0">
          <dt className={muted}>Berkas</dt>
          <dd className="tabular m-0">{j.fileCount ?? "—"}</dd>
        </div>
        <div className="min-w-0">
          <dt className={muted}>Kedaluwarsa</dt>
          <dd className="m-0 [overflow-wrap:anywhere]">{j.expiresAt ? `${instant(j.expiresAt)}${left ? ` (${left})` : ""}` : "—"}</dd>
        </div>
        <div className="min-w-0">
          <dt className={muted}>Manifest SHA-256</dt>
          <dd className="tabular m-0 [overflow-wrap:anywhere]">
            {j.manifestSha256 ? <abbr title={j.manifestSha256}>{`${j.manifestSha256.slice(0, 12)}…`}</abbr> : "—"}
          </dd>
        </div>
      </dl>
      {j.state === "failed" && <p className={muted}>{`Ekspor gagal: ${failureText(j.errorCode)}. Mulai ekspor baru.`}</p>}
      {j.state === "expired" && <p className={muted}>Berkas sudah dihapus setelah 24 jam. Mulai ekspor baru bila masih diperlukan.</p>}
      {j.canDownload && ctx && <DownloadExportForm ctx={ctx} exportId={j.id} />}
    </li>
  );
}

// F2-06 (a): the page container lives on <main> (page.tsx) like every other page; this view fills it.
export function EksporView({ model, ctx = null }: { model: EksporModel; ctx?: RenderedContext | null }) {
  return (
    <>
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h1 className="m-0 min-w-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground [overflow-wrap:anywhere]">{TITLE}</h1>
        {model.kind === "ok" && (
          <Link href={`${ROUTE}/backup`} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>
            Lihat status backup
          </Link>
        )}
      </header>
      {model.kind === "blocked" ? (
        <BlockedState reason={model.reason} unblock={model.unblock} />
      ) : model.kind === "error" ? (
        <div role="alert" className="grid gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
          <p className="m-0 text-destructive">Daftar ekspor belum dapat ditampilkan. Tidak ada yang berubah.</p>
          <Link href={ROUTE} className="inline-flex min-h-[var(--target)] items-center self-start font-semibold text-primary">
            Coba Lagi
          </Link>
        </div>
      ) : (
        <>
          <section aria-label="Mulai ekspor" className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
            <p className="m-0 text-sm text-foreground">Satu berkas ZIP berisi seluruh data klinik, semua cabang:</p>
            <ul className="m-0 grid list-disc gap-0.5 pl-5 text-sm text-foreground">
              <li>Rekam medis (PDF dan format standar FHIR)</li>
              <li>Foto klinis</li>
              <li>Keuangan dan CRM (CSV, bisa dibuka di Excel)</li>
            </ul>
            <p className={muted}>Pembuatan berkas berjalan di latar. Muat ulang halaman ini untuk melihat statusnya; unduh dari Riwayat ekspor dalam 24 jam setelah siap, lalu berkas dihapus otomatis.</p>
            <details className="min-w-0">
              <summary className="inline-flex min-h-[var(--target)] cursor-pointer items-center text-sm font-semibold text-primary">Detail teknis</summary>
              <p className={muted}>Rekam medis sebagai bundle FHIR dan PDF per rekam, media klinis terpisah, data keuangan dan CRM sebagai CSV, dengan manifest SHA-256 untuk setiap berkas.</p>
            </details>
            {model.canStart && ctx ? (
              <StartExportForm ctx={ctx} />
            ) : (
              <p role="status" className="m-0 font-semibold">{`${model.startBlocked ?? "Ekspor tidak tersedia saat ini"}.`}</p>
            )}
            <p className={muted}>Setiap permintaan dan unduhan ekspor tercatat di Log Audit.</p>
          </section>
          <section aria-labelledby="ekspor-daftar" className="grid min-w-0 gap-2">
            <h2 id="ekspor-daftar" className="m-0 text-base font-semibold text-foreground">Riwayat ekspor</h2>
            {model.jobs.length === 0 ? (
              <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-[var(--label-2)] shadow-xs">
                Belum ada ekspor.
              </p>
            ) : (
              <ul aria-label="Riwayat ekspor" className="m-0 grid list-none overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
                {model.jobs.map((j) => (
                  <JobRow key={j.id} j={j} now={model.now} ctx={ctx} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}
